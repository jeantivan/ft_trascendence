import { prisma } from "@/lib/prisma";
import { hasPrismaCode } from "@/lib/prisma-errors";
import { Prisma, type PrismaClient, type GlobalRole } from "@/generated/prisma/client";
import { stripCardiacMetrics } from "@/lib/user/strip-cardiac-metrics";
import { recordAudit } from "@/lib/gdpr/audit";
import { HEALTH_CONSENT_UPDATED_CHANNEL } from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";

export class UserAlreadyExistsError extends Error {
  constructor(message = "User already exists") {
    super(message);
    this.name = "UserAlreadyExistsError";
  }
}

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string | null;
  nick: string;
  roleGlobal: GlobalRole;
  image?: string | null;
  blockedAt?: Date | null;
  statsPublic?: boolean;
  showOnline?: boolean;
  notificationsEnabled?: boolean;
  healthConsentAt?: Date | null;
  healthConsentVersion?: number | null;
}

export interface CreateUserInput {
  email: string;
  passwordHash?: string | null;
  nick: string;
}

export interface UpdatePrivacySettingsInput {
  statsPublic?: boolean;
  showOnline?: boolean;
  notificationsEnabled?: boolean;
}

export const CURRENT_HEALTH_CONSENT_VERSION = 1;

export interface UserRepository {
  findByEmail(email: string): Promise<AuthUser | null>;
  findById(id: string): Promise<AuthUser | null>;
  createUser(input: CreateUserInput): Promise<AuthUser>;
  updateNick(id: string, nick: string): Promise<AuthUser>;
  updateEmail(id: string, email: string): Promise<AuthUser>;
  updatePassword(id: string, passwordHash: string): Promise<AuthUser>;
  // afterWrite runs in the same transaction: if it throws, nothing is saved
  updatePrivacy(
    id: string,
    settings: UpdatePrivacySettingsInput,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<AuthUser>;
  giveHealthConsent(id: string, version: number): Promise<AuthUser>;
  withdrawHealthConsent(id: string): Promise<AuthUser>;
  purgeHealthData(id: string): Promise<void>;
}

export const authUserSelect = {
  id: true,
  email: true,
  passwordHash: true,
  nick: true,
  roleGlobal: true,
  image: true,
  blockedAt: true,
  statsPublic: true,
  showOnline: true,
  notificationsEnabled: true,
  healthConsentAt: true,
  healthConsentVersion: true,
} as const;

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  private toAuthUser(user: {
    id: string;
    email: string;
    passwordHash: string | null;
    nick: string | null;
    roleGlobal: GlobalRole;
    image?: string | null;
    blockedAt?: Date | null;
    statsPublic?: boolean;
    showOnline?: boolean;
    notificationsEnabled?: boolean;
    healthConsentAt?: Date | null;
    healthConsentVersion?: number | null;
  }): AuthUser {
    return {
      id: user.id,
      email: user.email,
      passwordHash: user.passwordHash,
      nick: user.nick ?? "",
      roleGlobal: user.roleGlobal,
      image: user.image ?? null,
      blockedAt: user.blockedAt ?? null,
      statsPublic: user.statsPublic ?? false,
      showOnline: user.showOnline ?? true,
      notificationsEnabled: user.notificationsEnabled ?? true,
      healthConsentAt: user.healthConsentAt ?? null,
      healthConsentVersion: user.healthConsentVersion ?? null,
    };
  }

  async findByEmail(email: string): Promise<AuthUser | null> {
    const user = await this.db.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      select: authUserSelect,
    });
    if (!user) return null;
    return this.toAuthUser(user);
  }

  async findById(id: string): Promise<AuthUser | null> {
    const user = await this.db.user.findUnique({
      where: { id },
      select: authUserSelect,
    });
    if (!user) return null;
    return this.toAuthUser(user);
  }

  async createUser(input: CreateUserInput): Promise<AuthUser> {
    try {
      const user = await this.db.user.create({
        data: {
          email: input.email.toLowerCase().trim(),
          passwordHash: input.passwordHash ?? null,
          nick: input.nick.trim(),
        },
        select: authUserSelect,
      });
      return this.toAuthUser(user);
    } catch (error: unknown) {
      if (hasPrismaCode(error, "P2002")) {
        throw new UserAlreadyExistsError("User with this email already exists");
      }
      throw error;
    }
  }

  async updateNick(id: string, nick: string): Promise<AuthUser> {
    const user = await this.db.user.update({
      where: { id },
      data: { nick: nick.trim() },
      select: authUserSelect,
    });
    return this.toAuthUser(user);
  }

  async updateEmail(id: string, email: string): Promise<AuthUser> {
    try {
      const user = await this.db.user.update({
        where: { id },
        data: { email: email.toLowerCase().trim() },
        select: authUserSelect,
      });
      return this.toAuthUser(user);
    } catch (error: unknown) {
      if (hasPrismaCode(error, "P2002")) {
        throw new UserAlreadyExistsError("User with this email already exists");
      }
      throw error;
    }
  }

  async updatePassword(id: string, passwordHash: string): Promise<AuthUser> {
    const user = await this.db.user.update({
      where: { id },
      data: { passwordHash },
      select: authUserSelect,
    });
    return this.toAuthUser(user);
  }

  async updatePrivacy(
    id: string,
    settings: UpdatePrivacySettingsInput,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<AuthUser> {
    return this.db.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          ...(settings.statsPublic !== undefined && { statsPublic: settings.statsPublic }),
          ...(settings.showOnline !== undefined && { showOnline: settings.showOnline }),
          ...(settings.notificationsEnabled !== undefined && { notificationsEnabled: settings.notificationsEnabled }),
        },
        select: authUserSelect,
      });
      await afterWrite?.(tx);
      return this.toAuthUser(user);
    });
  }

  private async setHealthConsent(
    id: string,
    consent: { healthConsentAt: Date | null; healthConsentVersion: number | null },
    action: "consent_given" | "consent_withdrawn"
  ): Promise<AuthUser> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;

      const current = await tx.user.findUniqueOrThrow({
        where: { id },
        select: authUserSelect,
      });

      const unchanged =
        action === "consent_given"
          ? current.healthConsentAt !== null &&
            current.healthConsentVersion === consent.healthConsentVersion
          : current.healthConsentAt === null;

      if (unchanged) {
        return this.toAuthUser(current);
      }

      const user = await tx.user.update({
        where: { id },
        data: consent,
        select: authUserSelect,
      });

      await recordAudit(tx, {
        actorId: id,
        subjectId: id,
        actorRole: null,
        action,
        resource: "health_consent",
        resourceId: null,
      });

      await publish(tx, HEALTH_CONSENT_UPDATED_CHANNEL, { athleteId: id });

      return this.toAuthUser(user);
    });
  }

  async giveHealthConsent(id: string, version: number): Promise<AuthUser> {
    return this.setHealthConsent(
      id,
      { healthConsentAt: new Date(), healthConsentVersion: version },
      "consent_given"
    );
  }

  async withdrawHealthConsent(id: string): Promise<AuthUser> {
    return this.setHealthConsent(
      id,
      { healthConsentAt: null, healthConsentVersion: null },
      "consent_withdrawn"
    );
  }

  async purgeHealthData(id: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;

      await tx.feedback.deleteMany({
        where: { athleteId: id },
      });

      const logsWithExtra = await tx.sessionLog.findMany({
        where: {
          athleteId: id,
          extra: { not: Prisma.JsonNullValueFilter.AnyNull },
        },
        select: { id: true, extra: true },
      });

      for (const log of logsWithExtra) {
        const cleaned = stripCardiacMetrics(log.extra);
        await tx.sessionLog.update({
          where: { id: log.id },
          data: {
            extra: cleaned === null ? Prisma.DbNull : (cleaned as Prisma.InputJsonValue),
          },
        });
      }

      await tx.sessionLog.updateMany({
        where: { athleteId: id },
        data: { rpe: null },
      });

      await recordAudit(tx, {
        actorId: id,
        subjectId: id,
        actorRole: null,
        action: "delete",
        resource: "health_data",
        resourceId: null,
      });

      await publish(tx, HEALTH_CONSENT_UPDATED_CHANNEL, { athleteId: id });
    });
  }
}

export const userRepository: UserRepository = new PrismaUserRepository();
