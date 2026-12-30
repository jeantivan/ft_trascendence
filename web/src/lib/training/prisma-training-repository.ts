import { prisma } from "@/lib/prisma";
import { hasPrismaCode } from "@/lib/prisma-errors";
import { CURRENT_HEALTH_CONSENT_VERSION } from "@/lib/auth/user-repository";
import { recordAudit } from "@/lib/gdpr/audit";
import { isDbId } from "@/lib/permissions/is-db-id";
import { normalizeId } from "@/lib/org/schemas";
import {
  areSessionMetricsConsistent,
  computeScheduledAtUtc,
  INCONSISTENT_SESSION_METRICS_MESSAGE,
} from "@/lib/training/units";
import {
  Prisma,
  type PrismaClient,
  type MembershipRole,
  type SessionOrigin,
  type SessionType,
} from "@/generated/prisma/client";
import { isDuplicateTemplateAssignment } from "./duplicate-assignment";
import {
  CUSTOMIZED_SESSION_ALREADY_EXISTS,
  HealthConsentRequiredError,
  SESSION_ALREADY_LOGGED,
  SESSION_LINKED_TO_EVENT,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
  TrainingConflictError,
  TrainingForbiddenError,
  TrainingNotFoundError,
  TrainingValidationError,
} from "./errors";
import type { RpeValue } from "./rpe";
import { excludeSubstitutedGroupSessions } from "./schedule";
import {
  getSessionLogInvariantError,
  hasSessionLogHealthData,
  normalizeSessionLogExtra,
  type SessionLogExtra,
} from "./schemas";
import {
  DEFAULT_SESSION_LOG_LIST_LIMIT,
  MAX_SESSION_LOG_LIST_LIMIT,
  type AssignTrainingTemplateInput,
  type CreateCustomizedSessionInput,
  type CreateFreeSessionInput,
  type CreateFreeSessionWithLogInput,
  type CreateSessionLogInput,
  type CreateTrainingTemplateInput,
  type CustomizedSessionCreateCallback,
  type FreeSessionLoggedUpdateCallback,
  type FreeSessionWithLogData,
  type GetOwnSessionLogInput,
  type GetSessionLogForAthleteInput,
  type GetSessionLogForManagerInput,
  type ListAthleteSessionLogsInput,
  type ListOwnSessionLogsInput,
  type ListSessionLogsForSessionInput,
  type SessionLogBeforeUpdateCallback,
  type SessionLogData,
  type SessionLogDeleteCallback,
  type SessionLogMutationCallback,
  type SessionLogPreviousVolumeState,
  type SessionLogReadCallback,
  type SessionLogUpdateCallback,
  type TrainingAssignCallback,
  type TrainingMutationCallback,
  type TrainingRepository,
  type TrainingSessionData,
  type TrainingSessionMutationCallback,
  type TrainingSessionMutationTarget,
  type TrainingTemplateData,
  type UpdateFreeSessionInput,
  type UpdateManagerSessionInput,
  type UpdateSessionLogInput,
  type UpdateTrainingTemplateInput,
} from "./types";

function normalizeSessionLogListLimit(limit?: number): number {
  if (limit === undefined) {
    return DEFAULT_SESSION_LOG_LIST_LIMIT;
  }
  if (!Number.isInteger(limit) || limit < 1) {
    return 1;
  }
  return Math.min(limit, MAX_SESSION_LOG_LIST_LIMIT);
}

type PrismaTemplateWithSessions = {
  id: string;
  orgId: string;
  name: string;
  createdBy: string | null;
  sessions: Array<{
    sessionType: SessionType;
    dayOffset: number;
    position: number;
    targetDistanceM: number | null;
    targetDurationS: number | null;
    targetPaceSPerKm: number | null;
  }>;
};

function toTemplateData(template: PrismaTemplateWithSessions): TrainingTemplateData {
  return {
    id: template.id,
    orgId: template.orgId,
    name: template.name,
    createdBy: template.createdBy,
    sessions: template.sessions.map((s) => ({
      sessionType: s.sessionType,
      dayOffset: s.dayOffset,
      position: s.position,
      targetDistanceM: s.targetDistanceM,
      targetDurationS: s.targetDurationS,
      targetPaceSPerKm: s.targetPaceSPerKm,
    })),
  };
}

export function toSessionData(row: TrainingSessionData): TrainingSessionData {
  return {
    id: row.id,
    orgId: row.orgId,
    origin: row.origin,
    sessionType: row.sessionType,
    targetDistanceM: row.targetDistanceM,
    targetDurationS: row.targetDurationS,
    targetPaceSPerKm: row.targetPaceSPerKm,
    scheduledAt: row.scheduledAt,
    groupId: row.groupId,
    athleteId: row.athleteId,
    sourceTemplateId: row.sourceTemplateId,
    customizesSessionId: row.customizesSessionId,
  };
}

function parseStoredExtra(raw: unknown): SessionLogExtra | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as SessionLogExtra;
  return Object.keys(obj).length > 0 ? { ...obj } : null;
}

export function toSessionLogData(row: {
  id: string;
  sessionId: string;
  athleteId: string;
  completed: boolean;
  rpe: number | null;
  distanceM: number | null;
  durationS: number | null;
  performedAt: Date;
  extra: unknown;
}): SessionLogData {
  return {
    id: row.id,
    sessionId: row.sessionId,
    athleteId: row.athleteId,
    completed: row.completed,
    rpe: row.rpe as RpeValue | null,
    distanceM: row.distanceM,
    durationS: row.durationS,
    performedAt: row.performedAt,
    extra: parseStoredExtra(row.extra),
  };
}

function assertSessionLogInvariants(state: {
  completed: boolean;
  rpe: number | null;
  extra: SessionLogExtra | null;
}): void {
  const violation = getSessionLogInvariantError(state);
  if (violation) {
    throw new TrainingValidationError(violation.message);
  }
}

function assertExistingLogSessionAccess(
  session: Pick<LockedSessionRow, "origin" | "athleteId">,
  normalizedAthleteId: string
): void {
  if (session.origin === "template") {
    if (session.athleteId !== null) {
      throw new TrainingNotFoundError();
    }
    return;
  }
  if (
    session.athleteId === null ||
    normalizeId(session.athleteId) !== normalizedAthleteId
  ) {
    throw new TrainingNotFoundError();
  }
}

interface LockedUserHealthConsent {
  id: string;
  healthConsentAt: Date | null;
  healthConsentVersion: number | null;
}

// Locks the Athlete's User row FOR NO KEY UPDATE before locking sessions/session_logs:
// - Keeps lock order users -> sessions -> session_logs, matching purgeHealthData and deleteAccount.
// - Conflicts with FOR UPDATE in purgeHealthData / withdrawHealthConsent / giveHealthConsent so
//   health writes and consent withdrawals/purges serialize cleanly without orphaned health data.
// - Serializes concurrent SessionLog writes and deletes by the same Athlete so calculateVolumeTrend
//   inside afterWrite always observes earlier committed mutations and never misses or falsely fires
//   a Volume Alert.
// - Compatible with FOR KEY SHARE taken by notification inserts (users FK), avoiding deadlocks
//   with Manager session updates/deletes that hold sessions FOR UPDATE and notify the Athlete.
async function lockAthleteForSessionLogWrite(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<LockedUserHealthConsent> {
  if (!isDbId(userId)) {
    throw new TrainingNotFoundError();
  }
  const normalizedUserId = normalizeId(userId);
  const rows = await tx.$queryRaw<LockedUserHealthConsent[]>`
    SELECT
      id,
      health_consent_at AS "healthConsentAt",
      health_consent_version AS "healthConsentVersion"
    FROM users
    WHERE id = ${normalizedUserId}::uuid
    FOR NO KEY UPDATE
  `;
  if (rows.length === 0) {
    throw new TrainingNotFoundError();
  }
  return rows[0];
}

async function enforceOrGrantHealthConsent(
  tx: Prisma.TransactionClient,
  lockedUser: LockedUserHealthConsent | null,
  options: {
    requiresHealthData: boolean;
    grantHealthConsent: boolean;
  }
): Promise<boolean> {
  if (!options.requiresHealthData && !options.grantHealthConsent) {
    return false;
  }
  if (!lockedUser) {
    throw new TrainingNotFoundError();
  }

  if (options.grantHealthConsent) {
    const alreadyCurrent =
      lockedUser.healthConsentAt !== null &&
      lockedUser.healthConsentVersion === CURRENT_HEALTH_CONSENT_VERSION;
    if (!alreadyCurrent) {
      await tx.user.update({
        where: { id: lockedUser.id },
        data: {
          healthConsentAt: new Date(),
          healthConsentVersion: CURRENT_HEALTH_CONSENT_VERSION,
        },
      });
      await recordAudit(tx, {
        actorId: lockedUser.id,
        subjectId: lockedUser.id,
        actorRole: null,
        action: "consent_given",
        resource: "health_consent",
        resourceId: null,
      });
      return true;
    }
    return false;
  }

  if (options.requiresHealthData && lockedUser.healthConsentAt === null) {
    throw new HealthConsentRequiredError();
  }
  return false;
}

// Locks the TrainingSession row FOR KEY SHARE so:
// - Multiple Athletes in the same group can log the same template session concurrently.
// - Manager mutations (updateManagerSession, deleteManagerSession, createCustomizedSession)
//   and Athlete deleteFreeSession (all FOR UPDATE on sessions) serialize cleanly against logs.
async function lockSessionForLog(
  tx: Prisma.TransactionClient,
  orgId: string,
  sessionId: string
): Promise<LockedSessionRow> {
  if (!isDbId(orgId) || !isDbId(sessionId)) {
    throw new TrainingNotFoundError();
  }
  const normalizedOrgId = normalizeId(orgId);
  const normalizedSessionId = normalizeId(sessionId);
  const rows = await tx.$queryRaw<LockedSessionRow[]>`
    SELECT
      id,
      org_id AS "orgId",
      origin,
      session_type AS "sessionType",
      group_id AS "groupId",
      athlete_id AS "athleteId",
      target_distance_m AS "targetDistanceM",
      target_duration_s AS "targetDurationS",
      target_pace_s_per_km AS "targetPaceSPerKm"
    FROM sessions
    WHERE id = ${normalizedSessionId}::uuid
    FOR KEY SHARE
  `;
  if (rows.length === 0 || normalizeId(rows[0].orgId) !== normalizedOrgId) {
    throw new TrainingNotFoundError();
  }
  return rows[0];
}

async function resolvePerformedAt(
  tx: Prisma.TransactionClient,
  orgId: string,
  performedAt: string | undefined,
  fallback: () => Date
): Promise<Date> {
  if (performedAt === undefined) {
    return fallback();
  }
  const trimmed = performedAt.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return resolveClubScheduledAt(tx, orgId, trimmed);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 1970) {
    throw new TrainingValidationError("Fecha de realización inválida");
  }
  return parsed;
}

// Locks the template row inside the transaction so concurrent updates/deletes/assignments
// serialize cleanly without P2002, P2003, or P2025 under READ COMMITTED.
// - "update": FOR NO KEY UPDATE (allows external FOR KEY SHARE FK checks while blocking updates/deletes/assigns)
// - "delete": FOR UPDATE (blocks FK references while removing the primary key)
// - "assign": FOR SHARE (allows concurrent assignments while waiting for update/delete)
async function lockTemplate(
  tx: Prisma.TransactionClient,
  orgId: string,
  id: string,
  mode: "update" | "delete" | "assign"
): Promise<void> {
  if (!isDbId(orgId) || !isDbId(id)) {
    throw new TrainingNotFoundError();
  }
  const normalizedId = normalizeId(id);
  let rows: { id: string; org_id: string }[];
  switch (mode) {
    case "update":
      rows = await tx.$queryRaw<{ id: string; org_id: string }[]>`
        SELECT id, org_id FROM training_templates WHERE id = ${normalizedId}::uuid FOR NO KEY UPDATE
      `;
      break;
    case "assign":
      rows = await tx.$queryRaw<{ id: string; org_id: string }[]>`
        SELECT id, org_id FROM training_templates WHERE id = ${normalizedId}::uuid FOR SHARE
      `;
      break;
    case "delete":
      rows = await tx.$queryRaw<{ id: string; org_id: string }[]>`
        SELECT id, org_id FROM training_templates WHERE id = ${normalizedId}::uuid FOR UPDATE
      `;
      break;
  }
  if (rows.length === 0 || normalizeId(rows[0].org_id) !== normalizeId(orgId)) {
    throw new TrainingNotFoundError();
  }
}

// Always acquire after lockTemplate so lock ordering stays consistent (templates -> groups).
// Decision (#238 row 10): uses FOR NO KEY UPDATE so concurrent assignments to the same group
// serialize and the duplicate check sees committed rows from an earlier click/retry, while
// remaining compatible with external FOR KEY SHARE FK checks (e.g. adding GroupMembers) and
// still serializing with a concurrent group delete (FOR UPDATE).
async function lockGroupForAssign(
  tx: Prisma.TransactionClient,
  orgId: string,
  groupId: string
): Promise<void> {
  if (!isDbId(orgId) || !isDbId(groupId)) {
    throw new TrainingNotFoundError();
  }
  const rows = await tx.$queryRaw<{ id: string; org_id: string }[]>`
    SELECT id, org_id FROM groups WHERE id = ${normalizeId(groupId)}::uuid FOR NO KEY UPDATE
  `;
  if (rows.length === 0 || normalizeId(rows[0].org_id) !== normalizeId(orgId)) {
    throw new TrainingNotFoundError();
  }
}

interface LockedSessionRow {
  id: string;
  orgId: string;
  origin: SessionOrigin;
  sessionType: SessionType;
  groupId: string | null;
  athleteId: string | null;
  targetDistanceM: number | null;
  targetDurationS: number | null;
  targetPaceSPerKm: number | null;
}

// Locks the TrainingSession row FOR UPDATE inside the transaction.
// Why FOR UPDATE (not FOR NO KEY UPDATE): inserting a SessionLog or linking an Event
// takes a FOR KEY SHARE lock on sessions(id) via its foreign key. Only FOR UPDATE
// conflicts with FOR KEY SHARE, so concurrent Manager writes and Athlete SessionLog /
// Event links serialize cleanly without bypassing the conflict guards.
async function lockSessionForWrite(
  tx: Prisma.TransactionClient,
  orgId: string,
  sessionId: string
): Promise<LockedSessionRow> {
  if (!isDbId(orgId) || !isDbId(sessionId)) {
    throw new TrainingNotFoundError();
  }
  const normalizedOrgId = normalizeId(orgId);
  const normalizedSessionId = normalizeId(sessionId);
  const rows = await tx.$queryRaw<LockedSessionRow[]>`
    SELECT
      id,
      org_id AS "orgId",
      origin,
      session_type AS "sessionType",
      group_id AS "groupId",
      athlete_id AS "athleteId",
      target_distance_m AS "targetDistanceM",
      target_duration_s AS "targetDurationS",
      target_pace_s_per_km AS "targetPaceSPerKm"
    FROM sessions
    WHERE id = ${normalizedSessionId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0 || normalizeId(rows[0].orgId) !== normalizedOrgId) {
    throw new TrainingNotFoundError();
  }
  return rows[0];
}

async function isActiveClubAthlete(
  tx: Prisma.TransactionClient,
  orgId: string,
  userId: string
): Promise<boolean> {
  const membership = await tx.membership.findUnique({
    where: {
      userId_orgId: {
        userId: normalizeId(userId),
        orgId: normalizeId(orgId),
      },
    },
    select: { role: true },
  });
  return membership?.role === "athlete";
}

async function resolveClubScheduledAt(
  tx: Prisma.TransactionClient,
  orgId: string,
  calendarDate: string
): Promise<Date> {
  const org = await tx.organization.findUnique({
    where: { id: normalizeId(orgId) },
    select: { timezone: true },
  });
  if (!org) {
    throw new TrainingNotFoundError();
  }
  return computeScheduledAtUtc(calendarDate, 0, org.timezone);
}

async function findGroupAthletesToNotify(
  tx: Prisma.TransactionClient,
  orgId: string,
  groupId: string,
  sessionId: string
): Promise<string[]> {
  const normalizedOrgId = normalizeId(orgId);
  const groupAthletes = await tx.groupMember.findMany({
    where: {
      groupId,
      user: {
        memberships: {
          some: {
            orgId: normalizedOrgId,
            role: "athlete",
          },
        },
      },
    },
    select: { userId: true },
  });

  const substitutions = await tx.trainingSession.findMany({
    where: {
      orgId: normalizedOrgId,
      origin: "customized",
      customizesSessionId: sessionId,
      athleteId: { not: null },
    },
    select: { athleteId: true },
  });

  const substitutedAthleteIds = new Set<string>();
  for (const row of substitutions) {
    if (row.athleteId !== null) {
      substitutedAthleteIds.add(normalizeId(row.athleteId));
    }
  }

  return groupAthletes
    .map((m) => m.userId)
    .filter((userId) => !substitutedAthleteIds.has(normalizeId(userId)));
}

async function resolveManagerWritableSession(
  tx: Prisma.TransactionClient,
  orgId: string,
  sessionId: string
): Promise<{
  session: LockedSessionRow;
  target: TrainingSessionMutationTarget;
}> {
  const normalizedOrgId = normalizeId(orgId);
  const session = await lockSessionForWrite(tx, normalizedOrgId, sessionId);

  if (session.origin === "free") {
    const isVisibleFreeSession =
      session.athleteId !== null &&
      (await isActiveClubAthlete(tx, normalizedOrgId, session.athleteId));
    if (isVisibleFreeSession) {
      throw new TrainingForbiddenError(
        "Un Manager no puede modificar ni eliminar una Free Session"
      );
    }
    throw new TrainingNotFoundError();
  }

  if (session.origin === "customized") {
    if (
      session.athleteId === null ||
      !(await isActiveClubAthlete(tx, normalizedOrgId, session.athleteId))
    ) {
      throw new TrainingNotFoundError();
    }
  } else if (session.athleteId !== null) {
    throw new TrainingNotFoundError();
  }

  const existingLog = await tx.sessionLog.findFirst({
    where: { sessionId: session.id },
    select: { id: true },
  });
  if (existingLog) {
    throw new TrainingConflictError(
      "No se puede modificar ni eliminar una sesión que ya tiene registros",
      SESSION_ALREADY_LOGGED
    );
  }

  let target: TrainingSessionMutationTarget;
  if (session.origin === "customized") {
    target = {
      kind: "customized",
      sessionId: session.id,
      athleteId: session.athleteId!,
    };
  } else if (session.groupId !== null) {
    const athleteIds = await findGroupAthletesToNotify(
      tx,
      normalizedOrgId,
      session.groupId,
      session.id
    );
    target = {
      kind: "group",
      sessionId: session.id,
      groupId: session.groupId,
      athleteIds,
    };
  } else {
    target = {
      kind: "group_orphan",
      sessionId: session.id,
    };
  }

  return { session, target };
}

function assertMergedMetricsConsistent(
  session: Pick<
    LockedSessionRow,
    "targetDistanceM" | "targetDurationS" | "targetPaceSPerKm"
  >,
  input: Pick<
    UpdateManagerSessionInput,
    "targetDistanceM" | "targetDurationS" | "targetPaceSPerKm"
  >
): void {
  const hasMetricUpdate =
    input.targetDistanceM !== undefined ||
    input.targetDurationS !== undefined ||
    input.targetPaceSPerKm !== undefined;
  if (!hasMetricUpdate) {
    return;
  }

  const nextDistanceM =
    input.targetDistanceM !== undefined
      ? input.targetDistanceM
      : session.targetDistanceM;
  const nextDurationS =
    input.targetDurationS !== undefined
      ? input.targetDurationS
      : session.targetDurationS;
  const nextPaceSPerKm =
    input.targetPaceSPerKm !== undefined
      ? input.targetPaceSPerKm
      : session.targetPaceSPerKm;
  if (
    !areSessionMetricsConsistent(nextDistanceM, nextPaceSPerKm, nextDurationS)
  ) {
    throw new TrainingValidationError(INCONSISTENT_SESSION_METRICS_MESSAGE);
  }
}

function buildSessionUpdateData(
  input: UpdateManagerSessionInput,
  scheduledAt: Date | undefined
): Prisma.TrainingSessionUpdateInput {
  const data: Prisma.TrainingSessionUpdateInput = {};
  if (input.sessionType !== undefined) {
    data.sessionType = input.sessionType;
  }
  if (scheduledAt !== undefined) {
    data.scheduledAt = scheduledAt;
  }
  if (input.targetDistanceM !== undefined) {
    data.targetDistanceM = input.targetDistanceM;
  }
  if (input.targetDurationS !== undefined) {
    data.targetDurationS = input.targetDurationS;
  }
  if (input.targetPaceSPerKm !== undefined) {
    data.targetPaceSPerKm = input.targetPaceSPerKm;
  }
  return data;
}

async function resolveAthleteWritableFreeSession(
  tx: Prisma.TransactionClient,
  orgId: string,
  athleteId: string,
  sessionId: string
): Promise<LockedSessionRow> {
  const normalizedOrgId = normalizeId(orgId);
  const normalizedAthleteId = normalizeId(athleteId);
  const session = await lockSessionForWrite(tx, normalizedOrgId, sessionId);

  if (session.origin === "free") {
    if (
      session.athleteId !== null &&
      normalizeId(session.athleteId) === normalizedAthleteId
    ) {
      return session;
    }
    throw new TrainingNotFoundError();
  }

  if (session.origin === "customized") {
    if (
      session.athleteId !== null &&
      normalizeId(session.athleteId) === normalizedAthleteId
    ) {
      throw new TrainingForbiddenError(
        "Solo puedes modificar o eliminar tus propias Free Sessions"
      );
    }
    throw new TrainingNotFoundError();
  }

  if (session.groupId !== null) {
    const member = await tx.groupMember.findFirst({
      where: {
        groupId: session.groupId,
        userId: normalizedAthleteId,
        group: { orgId: normalizedOrgId },
      },
      select: { userId: true },
    });
    if (member) {
      throw new TrainingForbiddenError(
        "Solo puedes modificar o eliminar tus propias Free Sessions"
      );
    }
  }

  if (session.athleteId === null) {
    const ownLog = await tx.sessionLog.findUnique({
      where: {
        sessionId_athleteId: {
          sessionId: session.id,
          athleteId: normalizedAthleteId,
        },
      },
      select: { id: true },
    });
    if (ownLog) {
      throw new TrainingForbiddenError(
        "Solo puedes modificar o eliminar tus propias Free Sessions"
      );
    }
  }

  throw new TrainingNotFoundError();
}

export class PrismaTrainingRepository implements TrainingRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  async findRole(
    orgId: string,
    userId: string,
    tx?: Prisma.TransactionClient
  ): Promise<MembershipRole | null> {
    if (!isDbId(orgId) || !isDbId(userId)) {
      return null;
    }
    const client = tx ?? this.db;
    const membership = await client.membership.findUnique({
      where: {
        userId_orgId: {
          userId: normalizeId(userId),
          orgId: normalizeId(orgId),
        },
      },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  private async queryManagerIds(
    orgId: string,
    excludeUserId?: string,
    tx?: Prisma.TransactionClient
  ): Promise<string[]> {
    if (!isDbId(orgId) || (excludeUserId !== undefined && !isDbId(excludeUserId))) {
      return [];
    }
    const client = tx ?? this.db;
    const managers = await client.membership.findMany({
      where: {
        orgId: normalizeId(orgId),
        role: "manager",
        ...(excludeUserId !== undefined
          ? { userId: { not: normalizeId(excludeUserId) } }
          : {}),
      },
      select: { userId: true },
      orderBy: { userId: "asc" },
    });
    return managers.map((m) => m.userId);
  }

  async findOtherManagerIds(
    orgId: string,
    excludeUserId: string,
    tx?: Prisma.TransactionClient
  ): Promise<string[]> {
    return this.queryManagerIds(orgId, excludeUserId, tx);
  }

  async findManagerIds(
    orgId: string,
    tx?: Prisma.TransactionClient
  ): Promise<string[]> {
    return this.queryManagerIds(orgId, undefined, tx);
  }

  async findById(id: string): Promise<TrainingTemplateData | null> {
    if (!isDbId(id)) {
      return null;
    }
    const template = await this.db.trainingTemplate.findUnique({
      where: { id: normalizeId(id) },
      include: {
        sessions: {
          orderBy: { position: "asc" },
        },
      },
    });
    if (!template) return null;

    return toTemplateData(template);
  }

  async listForManager(orgId: string): Promise<TrainingTemplateData[]> {
    if (!isDbId(orgId)) {
      return [];
    }
    const templates = await this.db.trainingTemplate.findMany({
      where: { orgId: normalizeId(orgId) },
      include: {
        sessions: {
          orderBy: { position: "asc" },
        },
      },
      orderBy: { name: "asc" },
    });

    return templates.map(toTemplateData);
  }

  async listForAthlete(orgId: string, athleteId: string): Promise<TrainingTemplateData[]> {
    if (!isDbId(orgId) || !isDbId(athleteId)) {
      return [];
    }
    const templates = await this.db.trainingTemplate.findMany({
      where: {
        orgId: normalizeId(orgId),
        copies: {
          some: {
            group: {
              members: {
                some: {
                  userId: normalizeId(athleteId),
                },
              },
            },
          },
        },
      },
      include: {
        sessions: {
          orderBy: { position: "asc" },
        },
      },
      orderBy: { name: "asc" },
    });

    return templates.map(toTemplateData);
  }

  async create(
    input: CreateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData> {
    return await this.db.$transaction(async (tx) => {
      const template = await tx.trainingTemplate.create({
        data: {
          orgId: normalizeId(input.orgId),
          name: input.name,
          createdBy: normalizeId(input.createdBy),
          sessions: {
            create: input.sessions.map((s, index) => ({
              sessionType: s.sessionType,
              dayOffset: s.dayOffset,
              position: index,
              targetDistanceM: s.targetDistanceM ?? null,
              targetDurationS: s.targetDurationS ?? null,
              targetPaceSPerKm: s.targetPaceSPerKm ?? null,
            })),
          },
        },
        include: {
          sessions: {
            orderBy: { position: "asc" },
          },
        },
      });

      // Notify inside the transaction so a notification error rolls back the created template.
      await afterWrite?.(template.id, tx);

      return toTemplateData(template);
    });
  }

  async update(
    orgId: string,
    id: string,
    input: UpdateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData> {
    const normalizedId = normalizeId(id);
    return await this.db.$transaction(async (tx) => {
      await lockTemplate(tx, orgId, normalizedId, "update");

      // Replace TemplateSessions (0..n-1) rather than diffing positions; copied TrainingSessions
      // in groups are independent rows and keep their original values.
      if (input.sessions) {
        await tx.templateSession.deleteMany({
          where: { templateId: normalizedId },
        });
        await tx.templateSession.createMany({
          data: input.sessions.map((s, index) => ({
            templateId: normalizedId,
            sessionType: s.sessionType,
            dayOffset: s.dayOffset,
            position: index,
            targetDistanceM: s.targetDistanceM ?? null,
            targetDurationS: s.targetDurationS ?? null,
            targetPaceSPerKm: s.targetPaceSPerKm ?? null,
          })),
        });
      }

      const updated = await tx.trainingTemplate.update({
        where: { id: normalizedId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
        },
        include: {
          sessions: {
            orderBy: { position: "asc" },
          },
        },
      });

      await afterWrite?.(updated.id, tx);

      return toTemplateData(updated);
    });
  }

  async delete(
    orgId: string,
    id: string,
    afterWrite?: TrainingMutationCallback
  ): Promise<void> {
    const normalizedId = normalizeId(id);
    await this.db.$transaction(async (tx) => {
      await lockTemplate(tx, orgId, normalizedId, "delete");
      // TemplateSessions cascade-delete; copied TrainingSessions keep sourceTemplateId set to null.
      await tx.trainingTemplate.delete({
        where: { id: normalizedId },
      });
      await afterWrite?.(normalizedId, tx);
    });
  }

  async assignTemplateToGroup(
    input: AssignTrainingTemplateInput,
    afterAssign?: TrainingAssignCallback
  ): Promise<TrainingSessionData[]> {
    if (
      !isDbId(input.orgId) ||
      !isDbId(input.templateId) ||
      !isDbId(input.groupId)
    ) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedTemplateId = normalizeId(input.templateId);
    const normalizedGroupId = normalizeId(input.groupId);

    return await this.db.$transaction(async (tx) => {
      // Lock template then group in fixed order so concurrent delete/update and double-submits serialize cleanly.
      await lockTemplate(tx, normalizedOrgId, normalizedTemplateId, "assign");
      await lockGroupForAssign(tx, normalizedOrgId, normalizedGroupId);

      const org = await tx.organization.findUnique({
        where: { id: normalizedOrgId },
        select: { timezone: true },
      });
      if (!org) {
        throw new TrainingNotFoundError();
      }

      const templateSessions = await tx.templateSession.findMany({
        where: { templateId: normalizedTemplateId },
        orderBy: { position: "asc" },
      });

      const plannedSessions = templateSessions.map((s) => ({
        orgId: normalizedOrgId,
        origin: "template" as const,
        sessionType: s.sessionType,
        targetDistanceM: s.targetDistanceM,
        targetDurationS: s.targetDurationS,
        targetPaceSPerKm: s.targetPaceSPerKm,
        scheduledAt: computeScheduledAtUtc(
          input.startDate,
          s.dayOffset,
          org.timezone
        ),
        groupId: normalizedGroupId,
        athleteId: null,
        sourceTemplateId: normalizedTemplateId,
      }));

      if (plannedSessions.length > 0) {
        const uniqueDates = Array.from(
          new Map(
            plannedSessions.map((s) => [s.scheduledAt.getTime(), s.scheduledAt])
          ).values()
        );
        const existingSessions = await tx.trainingSession.findMany({
          where: {
            orgId: normalizedOrgId,
            groupId: normalizedGroupId,
            sourceTemplateId: normalizedTemplateId,
            origin: "template",
            scheduledAt: { in: uniqueDates },
          },
          select: { scheduledAt: true, sessionType: true },
        });
        if (isDuplicateTemplateAssignment(plannedSessions, existingSessions)) {
          throw new TrainingConflictError();
        }
      }

      const created = await tx.trainingSession.createManyAndReturn({
        data: plannedSessions,
      });

      const groupAthletes = await tx.groupMember.findMany({
        where: {
          groupId: normalizedGroupId,
          user: {
            memberships: {
              some: {
                orgId: normalizedOrgId,
                role: "athlete",
              },
            },
          },
        },
        select: { userId: true },
      });

      await afterAssign?.(
        groupAthletes.map((m) => m.userId),
        tx
      );

      return created.map(toSessionData);
    });
  }

  async getAthleteSchedule(
    orgId: string,
    athleteId: string
  ): Promise<TrainingSessionData[]> {
    if (!isDbId(orgId) || !isDbId(athleteId)) {
      return [];
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);

    // Known limit: customizesSessionId has no DB CHECK constraint tying it to the
    // same org or origin "template"; org/athlete filters prevent cross-club leaks.
    const sessions = await this.db.trainingSession.findMany({
      where: {
        orgId: normalizedOrgId,
        OR: [
          {
            origin: "template",
            group: {
              orgId: normalizedOrgId,
              members: {
                some: { userId: normalizedAthleteId },
              },
            },
          },
          {
            origin: "template",
            athleteId: null,
            logs: {
              some: { athleteId: normalizedAthleteId },
            },
          },
          {
            origin: { in: ["customized", "free"] },
            athleteId: normalizedAthleteId,
          },
        ],
      },
      include: {
        logs: {
          where: { athleteId: normalizedAthleteId },
          select: { sessionId: true },
        },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
    });

    const loggedSessionIds = new Set<string>();
    for (const session of sessions) {
      if (session.logs.length > 0) {
        loggedSessionIds.add(session.id);
      }
    }

    return excludeSubstitutedGroupSessions(
      sessions.map(toSessionData),
      loggedSessionIds
    );
  }

  async listClubSessions(orgId: string): Promise<TrainingSessionData[]> {
    if (!isDbId(orgId)) {
      return [];
    }
    const normalizedOrgId = normalizeId(orgId);
    const sessions = await this.db.trainingSession.findMany({
      where: {
        orgId: normalizedOrgId,
        OR: [
          {
            origin: "template",
            athleteId: null,
          },
          {
            origin: { in: ["customized", "free"] },
            athlete: {
              memberships: {
                some: {
                  orgId: normalizedOrgId,
                  role: "athlete",
                },
              },
            },
          },
        ],
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
    });
    return sessions.map(toSessionData);
  }

  async createCustomizedSession(
    input: CreateCustomizedSessionInput,
    afterCreate?: CustomizedSessionCreateCallback
  ): Promise<TrainingSessionData> {
    if (
      !isDbId(input.orgId) ||
      !isDbId(input.athleteId) ||
      (input.customizesSessionId !== null && !isDbId(input.customizesSessionId))
    ) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const normalizedCustomizesSessionId =
      input.customizesSessionId !== null
        ? normalizeId(input.customizesSessionId)
        : null;

    return await this.db.$transaction(async (tx) => {
      const targetIsAthlete = await isActiveClubAthlete(
        tx,
        normalizedOrgId,
        normalizedAthleteId
      );
      if (!targetIsAthlete) {
        throw new TrainingNotFoundError();
      }

      if (normalizedCustomizesSessionId !== null) {
        const parentSession = await lockSessionForWrite(
          tx,
          normalizedOrgId,
          normalizedCustomizesSessionId
        );

        if (parentSession.origin !== "template" || parentSession.athleteId !== null) {
          if (
            parentSession.athleteId !== null &&
            !(await isActiveClubAthlete(tx, normalizedOrgId, parentSession.athleteId))
          ) {
            throw new TrainingNotFoundError();
          }
          throw new TrainingValidationError(
            "Solo se pueden adaptar sesiones de grupo"
          );
        }

        if (parentSession.groupId === null) {
          throw new TrainingValidationError(
            "No se puede adaptar una Session cuyo Group ya no existe"
          );
        }

        const membershipInGroup = await tx.groupMember.findUnique({
          where: {
            groupId_userId: {
              groupId: parentSession.groupId,
              userId: normalizedAthleteId,
            },
          },
          select: { userId: true },
        });
        if (!membershipInGroup) {
          throw new TrainingValidationError(
            "El Athlete no pertenece al Group de la Session a adaptar"
          );
        }

        const existingAthleteLog = await tx.sessionLog.findFirst({
          where: {
            sessionId: parentSession.id,
            athleteId: normalizedAthleteId,
          },
          select: { id: true },
        });
        if (existingAthleteLog) {
          throw new TrainingConflictError(
            "No se puede adaptar una Session de grupo que este Athlete ya ha registrado",
            SESSION_ALREADY_LOGGED
          );
        }

        const existingCustomization = await tx.trainingSession.findFirst({
          where: {
            orgId: normalizedOrgId,
            origin: "customized",
            athleteId: normalizedAthleteId,
            customizesSessionId: parentSession.id,
          },
          select: { id: true },
        });
        if (existingCustomization) {
          throw new TrainingConflictError(
            "Ya existe una Customized Session para este Athlete sobre esta Session de grupo",
            CUSTOMIZED_SESSION_ALREADY_EXISTS
          );
        }
      }

      const scheduledAt = await resolveClubScheduledAt(
        tx,
        normalizedOrgId,
        input.scheduledAt
      );

      const created = await tx.trainingSession.create({
        data: {
          orgId: normalizedOrgId,
          origin: "customized",
          sessionType: input.sessionType,
          targetDistanceM: input.targetDistanceM,
          targetDurationS: input.targetDurationS,
          targetPaceSPerKm: input.targetPaceSPerKm,
          scheduledAt,
          groupId: null,
          athleteId: normalizedAthleteId,
          sourceTemplateId: null,
          customizesSessionId: normalizedCustomizesSessionId,
        },
      });

      await afterCreate?.(created.id, tx);

      return toSessionData(created);
    });
  }

  async updateManagerSession(
    orgId: string,
    sessionId: string,
    input: UpdateManagerSessionInput,
    afterWrite?: TrainingSessionMutationCallback
  ): Promise<TrainingSessionData> {
    if (!isDbId(orgId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);

    return await this.db.$transaction(async (tx) => {
      const { session, target } = await resolveManagerWritableSession(
        tx,
        normalizedOrgId,
        normalizedSessionId
      );

      assertMergedMetricsConsistent(session, input);

      const scheduledAt =
        input.scheduledAt !== undefined
          ? await resolveClubScheduledAt(tx, normalizedOrgId, input.scheduledAt)
          : undefined;

      const updated = await tx.trainingSession.update({
        where: { id: session.id },
        data: buildSessionUpdateData(input, scheduledAt),
      });

      await afterWrite?.(target, tx);

      return toSessionData(updated);
    });
  }

  async deleteManagerSession(
    orgId: string,
    sessionId: string,
    afterDelete?: TrainingSessionMutationCallback
  ): Promise<void> {
    if (!isDbId(orgId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);

    await this.db.$transaction(async (tx) => {
      const { session, target } = await resolveManagerWritableSession(
        tx,
        normalizedOrgId,
        normalizedSessionId
      );

      // Guarded by lockSessionForWrite (FOR UPDATE): linking an Event acquires
      // FOR KEY SHARE on sessions(id), so concurrent Event creation/edits serialize here.
      const activeLinkedEvent = await tx.event.findFirst({
        where: {
          sessionId: session.id,
          cancelledAt: null,
        },
        select: { id: true },
      });
      if (activeLinkedEvent) {
        throw new TrainingConflictError(
          "No se puede eliminar una sesión enlazada a un Event sin cancelar",
          SESSION_LINKED_TO_EVENT
        );
      }

      await tx.trainingSession.delete({
        where: { id: session.id },
      });

      await afterDelete?.(target, tx);
    });
  }

  private async createFreeSessionInTx(
    tx: Prisma.TransactionClient,
    input: CreateFreeSessionInput
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);

    if (
      !areSessionMetricsConsistent(
        input.targetDistanceM,
        input.targetPaceSPerKm,
        input.targetDurationS
      )
    ) {
      throw new TrainingValidationError(INCONSISTENT_SESSION_METRICS_MESSAGE);
    }

    const scheduledAt = await resolveClubScheduledAt(
      tx,
      normalizedOrgId,
      input.scheduledAt
    );

    const created = await tx.trainingSession.create({
      data: {
        orgId: normalizedOrgId,
        origin: "free",
        sessionType: input.sessionType,
        targetDistanceM: input.targetDistanceM,
        targetDurationS: input.targetDurationS,
        targetPaceSPerKm: input.targetPaceSPerKm,
        scheduledAt,
        groupId: null,
        athleteId: normalizedAthleteId,
        sourceTemplateId: null,
        customizesSessionId: null,
      },
    });

    return toSessionData(created);
  }

  async createFreeSession(
    input: CreateFreeSessionInput,
    tx?: Prisma.TransactionClient
  ): Promise<TrainingSessionData> {
    if (!isDbId(input.orgId) || !isDbId(input.athleteId)) {
      throw new TrainingNotFoundError();
    }
    if (tx) {
      return this.createFreeSessionInTx(tx, input);
    }
    return this.db.$transaction((innerTx) =>
      this.createFreeSessionInTx(innerTx, input)
    );
  }

  async updateFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateFreeSessionInput,
    afterLoggedUpdate?: FreeSessionLoggedUpdateCallback
  ): Promise<TrainingSessionData> {
    if (!isDbId(orgId) || !isDbId(athleteId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    return this.db.$transaction(async (tx) => {
      const session = await resolveAthleteWritableFreeSession(
        tx,
        normalizedOrgId,
        normalizedAthleteId,
        normalizedSessionId
      );

      assertMergedMetricsConsistent(session, input);

      const scheduledAt =
        input.scheduledAt !== undefined
          ? await resolveClubScheduledAt(tx, normalizedOrgId, input.scheduledAt)
          : undefined;

      const updated = await tx.trainingSession.update({
        where: { id: session.id },
        data: buildSessionUpdateData(input, scheduledAt),
      });

      if (updated.sessionType !== session.sessionType && afterLoggedUpdate) {
        // Data minimization: select only id (never rpe or extra) so changing the
        // sessionType of a logged Free Session can refresh /dashboard in real time.
        const existingLog = await tx.sessionLog.findUnique({
          where: {
            sessionId_athleteId: {
              sessionId: session.id,
              athleteId: normalizedAthleteId,
            },
          },
          select: { id: true },
        });
        if (existingLog) {
          await afterLoggedUpdate(
            { sessionLogId: existingLog.id, sessionId: session.id },
            tx
          );
        }
      }

      return toSessionData(updated);
    });
  }

  async deleteFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void> {
    if (!isDbId(orgId) || !isDbId(athleteId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    await this.db.$transaction(async (tx) => {
      // Lock Athlete's User row FOR NO KEY UPDATE first (users -> sessions -> session_logs)
      // so concurrent deleteFreeSession (cascading SessionLog) + create/updateSessionLog
      // serialize and never produce false Volume Alerts.
      await lockAthleteForSessionLogWrite(tx, normalizedAthleteId);

      const session = await resolveAthleteWritableFreeSession(
        tx,
        normalizedOrgId,
        normalizedAthleteId,
        normalizedSessionId
      );

      // Data minimization: select only id (never rpe or extra) so deleting a logged
      // Free Session can notify Managers of the cascaded SessionLog removal (#143).
      const existingLog = await tx.sessionLog.findUnique({
        where: {
          sessionId_athleteId: {
            sessionId: session.id,
            athleteId: normalizedAthleteId,
          },
        },
        select: { id: true },
      });

      // SessionLog cascades via ON DELETE CASCADE: Athletes own both their Free Sessions and metrics.
      await tx.trainingSession.delete({
        where: { id: session.id },
      });

      if (existingLog) {
        await afterDelete?.(
          { sessionLogId: existingLog.id, sessionId: session.id },
          tx
        );
      }
    });
  }

  async createSessionLog(
    input: CreateSessionLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<SessionLogData> {
    if (
      !isDbId(input.orgId) ||
      !isDbId(input.sessionId) ||
      !isDbId(input.athleteId)
    ) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedSessionId = normalizeId(input.sessionId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const extra = normalizeSessionLogExtra(input.extra);

    assertSessionLogInvariants({
      completed: input.completed,
      rpe: input.rpe,
      extra,
    });

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.rpe,
      extra,
    });
    const grantHealthConsent = input.grantHealthConsent === true;

    return this.db.$transaction(async (tx) => {
      const lockedUser = await lockAthleteForSessionLogWrite(tx, normalizedAthleteId);

      const session = await lockSessionForLog(
        tx,
        normalizedOrgId,
        normalizedSessionId
      );

      if (session.origin === "free" || session.origin === "customized") {
        if (
          session.athleteId === null ||
          normalizeId(session.athleteId) !== normalizedAthleteId
        ) {
          throw new TrainingNotFoundError();
        }
      } else {
        if (session.athleteId !== null || session.groupId === null) {
          throw new TrainingNotFoundError();
        }
        const member = await tx.groupMember.findFirst({
          where: {
            groupId: session.groupId,
            userId: normalizedAthleteId,
            group: { orgId: normalizedOrgId },
          },
          select: { userId: true },
        });
        if (!member) {
          throw new TrainingNotFoundError();
        }
        const substitution = await tx.trainingSession.findFirst({
          where: {
            orgId: normalizedOrgId,
            origin: "customized",
            athleteId: normalizedAthleteId,
            customizesSessionId: session.id,
          },
          select: { id: true },
        });
        if (substitution) {
          throw new TrainingConflictError(
            "Esta sesión ha sido sustituida por una sesión personalizada",
            SESSION_SUBSTITUTED
          );
        }
      }

      // Data minimization: check only id, never load rpe or extra.
      const existingLog = await tx.sessionLog.findUnique({
        where: {
          sessionId_athleteId: {
            sessionId: session.id,
            athleteId: normalizedAthleteId,
          },
        },
        select: { id: true },
      });
      if (existingLog) {
        throw new TrainingConflictError(
          "Ya existe un registro para esta sesión",
          SESSION_LOG_ALREADY_EXISTS
        );
      }

      const healthConsentGranted = await enforceOrGrantHealthConsent(
        tx,
        lockedUser,
        {
          requiresHealthData,
          grantHealthConsent,
        }
      );

      const performedAt = await resolvePerformedAt(
        tx,
        normalizedOrgId,
        input.performedAt,
        () => new Date()
      );

      let created;
      try {
        created = await tx.sessionLog.create({
          data: {
            sessionId: session.id,
            athleteId: normalizedAthleteId,
            completed: input.completed,
            rpe: input.rpe,
            distanceM: input.distanceM,
            durationS: input.durationS,
            performedAt,
            extra:
              extra === null
                ? Prisma.DbNull
                : (extra as Prisma.InputJsonValue),
          },
        });
      } catch (error) {
        if (hasPrismaCode(error, "P2002")) {
          throw new TrainingConflictError(
            "Ya existe un registro para esta sesión",
            SESSION_LOG_ALREADY_EXISTS
          );
        }
        throw error;
      }

      const logData = toSessionLogData(created);
      await afterWrite?.(logData, tx, { healthConsentGranted });
      return logData;
    });
  }

  async updateSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateSessionLogInput,
    afterWrite?: SessionLogUpdateCallback,
    beforeWrite?: SessionLogBeforeUpdateCallback
  ): Promise<SessionLogData> {
    if (!isDbId(orgId) || !isDbId(athleteId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    const normalizedExtra =
      input.extra !== undefined
        ? normalizeSessionLogExtra(input.extra)
        : undefined;

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.rpe,
      extra: normalizedExtra,
    });
    const grantHealthConsent = input.grantHealthConsent === true;

    return this.db.$transaction(async (tx) => {
      const lockedUser = await lockAthleteForSessionLogWrite(tx, normalizedAthleteId);

      const session = await lockSessionForLog(
        tx,
        normalizedOrgId,
        normalizedSessionId
      );

      assertExistingLogSessionAccess(session, normalizedAthleteId);

      const logRows = await tx.$queryRaw<
        Array<{
          id: string;
          completed: boolean;
          rpe: number | null;
          distanceM: number | null;
          performedAt: Date;
          extra: unknown;
        }>
      >`
        SELECT
          id,
          completed,
          rpe,
          distance_m AS "distanceM",
          performed_at AS "performedAt",
          extra
        FROM session_logs
        WHERE session_id = ${session.id}::uuid
          AND athlete_id = ${normalizedAthleteId}::uuid
        FOR NO KEY UPDATE
      `;
      if (logRows.length === 0) {
        throw new TrainingNotFoundError();
      }
      const lockedLog = logRows[0];

      const nextCompleted =
        input.completed !== undefined ? input.completed : lockedLog.completed;
      const nextRpe = input.rpe !== undefined ? input.rpe : lockedLog.rpe;
      const nextDistanceM =
        input.distanceM !== undefined ? input.distanceM : lockedLog.distanceM;
      const nextExtra =
        normalizedExtra !== undefined
          ? normalizedExtra
          : parseStoredExtra(lockedLog.extra);

      assertSessionLogInvariants({
        completed: nextCompleted,
        rpe: nextRpe,
        extra: nextExtra,
      });

      const healthConsentGranted = await enforceOrGrantHealthConsent(
        tx,
        lockedUser,
        {
          requiresHealthData,
          grantHealthConsent,
        }
      );

      const resolvedPerformedAt =
        input.performedAt !== undefined
          ? await resolvePerformedAt(
              tx,
              normalizedOrgId,
              input.performedAt,
              () => new Date()
            )
          : lockedLog.performedAt;

      const previous: SessionLogPreviousVolumeState = {
        completed: lockedLog.completed,
        distanceM: lockedLog.distanceM,
        performedAt: lockedLog.performedAt,
      };

      await beforeWrite?.(
        {
          athleteId: normalizedAthleteId,
          completed: nextCompleted,
          distanceM: nextDistanceM,
          performedAt: resolvedPerformedAt,
        },
        previous,
        tx
      );

      const data: Prisma.SessionLogUpdateInput = {};
      if (input.completed !== undefined) {
        data.completed = input.completed;
      }
      if (input.rpe !== undefined) {
        data.rpe = input.rpe;
      }
      if (input.distanceM !== undefined) {
        data.distanceM = input.distanceM;
      }
      if (input.durationS !== undefined) {
        data.durationS = input.durationS;
      }
      if (input.performedAt !== undefined) {
        data.performedAt = resolvedPerformedAt;
      }
      if (normalizedExtra !== undefined) {
        data.extra =
          normalizedExtra === null
            ? Prisma.DbNull
            : (normalizedExtra as Prisma.InputJsonValue);
      }

      // Updates only the session_logs row identified by (sessionId, athleteId);
      // any Manager Feedback written on an associated Event remains untouched (#2).
      const updated = await tx.sessionLog.update({
        where: { id: lockedLog.id },
        data,
      });

      const logData = toSessionLogData(updated);
      await afterWrite?.(logData, tx, previous, { healthConsentGranted });
      return logData;
    });
  }

  async deleteSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void> {
    if (!isDbId(orgId) || !isDbId(athleteId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    await this.db.$transaction(async (tx) => {
      // Lock Athlete's User row FOR NO KEY UPDATE first (users -> sessions -> session_logs)
      // so concurrent deleteSessionLog + create/updateSessionLog serialize and never produce
      // false Volume Alerts from a concurrently deleted log.
      await lockAthleteForSessionLogWrite(tx, normalizedAthleteId);

      const session = await lockSessionForLog(
        tx,
        normalizedOrgId,
        normalizedSessionId
      );

      assertExistingLogSessionAccess(session, normalizedAthleteId);

      // Data minimization: select only id under FOR UPDATE so concurrent deletes serialize without P2025.
      const logRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM session_logs
        WHERE session_id = ${session.id}::uuid
          AND athlete_id = ${normalizedAthleteId}::uuid
        FOR UPDATE
      `;
      if (logRows.length === 0) {
        throw new TrainingNotFoundError();
      }
      const lockedLogId = logRows[0].id;

      await tx.sessionLog.delete({
        where: { id: lockedLogId },
      });

      await afterDelete?.(
        { sessionLogId: lockedLogId, sessionId: session.id },
        tx
      );
    });
  }

  async createFreeSessionWithLog(
    input: CreateFreeSessionWithLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<FreeSessionWithLogData> {
    if (!isDbId(input.orgId) || !isDbId(input.athleteId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const extra = normalizeSessionLogExtra(input.log.extra);

    if (
      !areSessionMetricsConsistent(
        input.session.targetDistanceM,
        input.session.targetPaceSPerKm,
        input.session.targetDurationS
      )
    ) {
      throw new TrainingValidationError(INCONSISTENT_SESSION_METRICS_MESSAGE);
    }

    assertSessionLogInvariants({
      completed: input.log.completed,
      rpe: input.log.rpe,
      extra,
    });

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.log.rpe,
      extra,
    });
    const grantHealthConsent = input.log.grantHealthConsent === true;

    return this.db.$transaction(async (tx) => {
      const lockedUser = await lockAthleteForSessionLogWrite(tx, normalizedAthleteId);

      // Verify organization exists before mutating consent or creating rows.
      const scheduledAt = await resolveClubScheduledAt(
        tx,
        normalizedOrgId,
        input.session.scheduledAt
      );

      const healthConsentGranted = await enforceOrGrantHealthConsent(
        tx,
        lockedUser,
        {
          requiresHealthData,
          grantHealthConsent,
        }
      );

      const createdSessionRow = await tx.trainingSession.create({
        data: {
          orgId: normalizedOrgId,
          origin: "free",
          sessionType: input.session.sessionType,
          targetDistanceM: input.session.targetDistanceM,
          targetDurationS: input.session.targetDurationS,
          targetPaceSPerKm: input.session.targetPaceSPerKm,
          scheduledAt,
          groupId: null,
          athleteId: normalizedAthleteId,
          sourceTemplateId: null,
          customizesSessionId: null,
        },
      });
      const session = toSessionData(createdSessionRow);

      const performedAt = await resolvePerformedAt(
        tx,
        normalizedOrgId,
        input.log.performedAt,
        () => session.scheduledAt
      );

      const createdLogRow = await tx.sessionLog.create({
        data: {
          sessionId: session.id,
          athleteId: normalizedAthleteId,
          completed: input.log.completed,
          rpe: input.log.rpe,
          distanceM: input.log.distanceM,
          durationS: input.log.durationS,
          performedAt,
          extra:
            extra === null
              ? Prisma.DbNull
              : (extra as Prisma.InputJsonValue),
        },
      });
      const log = toSessionLogData(createdLogRow);

      await afterWrite?.(log, tx, { healthConsentGranted });
      return { session, log };
    });
  }

  async getSessionLogForManager(
    input: GetSessionLogForManagerInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData | null> {
    const { orgId, sessionId, athleteId } = input;
    if (
      !isDbId(orgId) ||
      !isDbId(sessionId) ||
      (athleteId !== undefined && !isDbId(athleteId))
    ) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);
    const normalizedAthleteId =
      athleteId !== undefined ? normalizeId(athleteId) : undefined;

    return this.db.$transaction(async (tx) => {
      const session = await tx.trainingSession.findUnique({
        where: { id: normalizedSessionId },
        select: { id: true, orgId: true, origin: true, athleteId: true },
      });
      if (!session || normalizeId(session.orgId) !== normalizedOrgId) {
        throw new TrainingNotFoundError();
      }

      let targetAthleteId: string;
      if (session.origin === "free" || session.origin === "customized") {
        if (session.athleteId === null) {
          throw new TrainingNotFoundError();
        }
        const ownerId = normalizeId(session.athleteId);
        if (normalizedAthleteId !== undefined && normalizedAthleteId !== ownerId) {
          throw new TrainingNotFoundError();
        }
        targetAthleteId = ownerId;
      } else {
        if (session.athleteId !== null) {
          throw new TrainingNotFoundError();
        }
        if (normalizedAthleteId === undefined) {
          throw new TrainingValidationError(
            "Debes indicar el Athlete para consultar el registro de una sesión de grupo"
          );
        }
        targetAthleteId = normalizedAthleteId;
      }

      if (!(await isActiveClubAthlete(tx, normalizedOrgId, targetAthleteId))) {
        throw new TrainingNotFoundError();
      }

      const row = await tx.sessionLog.findUnique({
        where: {
          sessionId_athleteId: {
            sessionId: session.id,
            athleteId: targetAthleteId,
          },
        },
      });
      const log = row ? toSessionLogData(row) : null;
      await afterRead(log ? [log] : [], tx);
      return log;
    });
  }

  async getSessionLogForAthlete(
    input: GetSessionLogForAthleteInput
  ): Promise<SessionLogData | null> {
    const { orgId, athleteId, sessionId } = input;
    if (!isDbId(orgId) || !isDbId(athleteId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    const session = await this.db.trainingSession.findUnique({
      where: { id: normalizedSessionId },
      select: {
        id: true,
        orgId: true,
        origin: true,
        groupId: true,
        athleteId: true,
      },
    });
    if (!session || normalizeId(session.orgId) !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }

    if (session.origin === "free" || session.origin === "customized") {
      if (
        session.athleteId === null ||
        normalizeId(session.athleteId) !== normalizedAthleteId
      ) {
        throw new TrainingNotFoundError();
      }
      const row = await this.db.sessionLog.findUnique({
        where: {
          sessionId_athleteId: {
            sessionId: session.id,
            athleteId: normalizedAthleteId,
          },
        },
      });
      return row ? toSessionLogData(row) : null;
    }

    if (session.athleteId !== null) {
      throw new TrainingNotFoundError();
    }

    const existingRow = await this.db.sessionLog.findUnique({
      where: {
        sessionId_athleteId: {
          sessionId: session.id,
          athleteId: normalizedAthleteId,
        },
      },
    });
    if (existingRow) {
      return toSessionLogData(existingRow);
    }

    if (session.groupId === null) {
      throw new TrainingNotFoundError();
    }
    const member = await this.db.groupMember.findFirst({
      where: {
        groupId: session.groupId,
        userId: normalizedAthleteId,
        group: { orgId: normalizedOrgId },
      },
      select: { userId: true },
    });
    if (!member) {
      throw new TrainingNotFoundError();
    }
    return null;
  }

  async getOwnSessionLog(
    input: GetOwnSessionLogInput
  ): Promise<SessionLogData | null> {
    const { orgId, athleteId, sessionId } = input;
    if (!isDbId(athleteId) || !isDbId(orgId) || !isDbId(sessionId)) {
      return null;
    }
    const row = await this.db.sessionLog.findFirst({
      where: {
        sessionId: normalizeId(sessionId),
        athleteId: normalizeId(athleteId),
        session: { orgId: normalizeId(orgId) },
      },
    });
    return row ? toSessionLogData(row) : null;
  }

  async listSessionLogsForSessionForManager(
    input: ListSessionLogsForSessionInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]> {
    const { orgId, sessionId, limit } = input;
    if (!isDbId(orgId) || !isDbId(sessionId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);
    const take = normalizeSessionLogListLimit(limit);

    return this.db.$transaction(async (tx) => {
      const session = await tx.trainingSession.findUnique({
        where: { id: normalizedSessionId },
        select: { id: true, orgId: true, origin: true, athleteId: true },
      });
      if (!session || normalizeId(session.orgId) !== normalizedOrgId) {
        throw new TrainingNotFoundError();
      }

      if (session.origin === "free" || session.origin === "customized") {
        if (
          session.athleteId === null ||
          !(await isActiveClubAthlete(tx, normalizedOrgId, session.athleteId))
        ) {
          throw new TrainingNotFoundError();
        }
      } else if (session.athleteId !== null) {
        throw new TrainingNotFoundError();
      }

      const rows = await tx.sessionLog.findMany({
        where: {
          sessionId: session.id,
          athlete: {
            memberships: {
              some: {
                orgId: normalizedOrgId,
                role: "athlete",
              },
            },
          },
        },
        orderBy: [{ performedAt: "desc" }, { id: "asc" }],
        take,
      });
      const logs = rows.map(toSessionLogData);
      await afterRead(logs, tx);
      return logs;
    });
  }

  async listAthleteSessionLogsForManager(
    input: ListAthleteSessionLogsInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]> {
    const { orgId, athleteId, limit } = input;
    if (!isDbId(orgId) || !isDbId(athleteId)) {
      throw new TrainingNotFoundError();
    }
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const take = normalizeSessionLogListLimit(limit);

    return this.db.$transaction(async (tx) => {
      if (!(await isActiveClubAthlete(tx, normalizedOrgId, normalizedAthleteId))) {
        throw new TrainingNotFoundError();
      }

      const rows = await tx.sessionLog.findMany({
        where: {
          athleteId: normalizedAthleteId,
          session: { orgId: normalizedOrgId },
        },
        orderBy: [{ performedAt: "desc" }, { id: "asc" }],
        take,
      });
      const logs = rows.map(toSessionLogData);
      await afterRead(logs, tx);
      return logs;
    });
  }

  async listOwnSessionLogs(
    input: ListOwnSessionLogsInput
  ): Promise<SessionLogData[]> {
    const { athleteId, orgId, limit } = input;
    if (!isDbId(athleteId) || (orgId !== undefined && !isDbId(orgId))) {
      return [];
    }
    const take = normalizeSessionLogListLimit(limit);
    const rows = await this.db.sessionLog.findMany({
      where: {
        athleteId: normalizeId(athleteId),
        ...(orgId !== undefined ? { session: { orgId: normalizeId(orgId) } } : {}),
      },
      orderBy: [{ performedAt: "desc" }, { id: "asc" }],
      take,
    });
    return rows.map(toSessionLogData);
  }
}

export const trainingRepository: TrainingRepository = new PrismaTrainingRepository();
