import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { normalizeId } from "@/lib/org/schemas";
import {
  assignTrainingTemplateSchema,
  createCustomizedSessionSchema,
  createFreeSessionSchema,
  createFreeSessionWithLogSchema,
  createSessionLogSchema,
  normalizeSessionLogExtra,
  trainingTemplateSchema,
  templateSessionSchema,
  trainingTemplateNameSchema,
  updateFreeSessionSchema,
  updateManagerSessionSchema,
  updateSessionLogSchema,
} from "./schemas";
import {
  CUSTOMIZED_SESSION_CREATED,
  CUSTOMIZED_SESSION_DELETED,
  CUSTOMIZED_SESSION_UPDATED,
  TRAINING_SESSION_DELETED,
  TRAINING_SESSION_UPDATED,
  TRAINING_TEMPLATE_ASSIGNED,
  TRAINING_TEMPLATE_CREATED,
  TRAINING_TEMPLATE_DELETED,
  TRAINING_TEMPLATE_UPDATED,
  type FreeSessionWithLogData,
  type SessionLogData,
  type TrainingNotify,
  type TrainingRepository,
  type TrainingSessionData,
  type TrainingSessionMutationTarget,
  type TrainingTemplateData,
  type TrainingTemplateManagerNotificationType,
} from "./types";
import {
  TrainingForbiddenError,
  TrainingNotFoundError,
  TrainingValidationError,
  type TemplateSessionErrorField,
  type TemplateValidationFieldErrors,
} from "./errors";

const updateTrainingTemplateSchema = z
  .object({
    name: trainingTemplateNameSchema.optional(),
    sessions: z
      .array(templateSessionSchema)
      .min(1, "La plantilla debe tener al menos una sesión")
      .optional(),
  })
  .refine(
    (data) => data.name !== undefined || data.sessions !== undefined,
    { message: "Debe proporcionar al menos un campo para actualizar" }
  );

function buildTemplateValidationError(error: z.ZodError): TrainingValidationError {
  const message = error.issues[0]?.message ?? "Datos inválidos";
  const fieldErrors: TemplateValidationFieldErrors = {};

  for (const issue of error.issues) {
    if (issue.path[0] === "name" && !fieldErrors.name) {
      fieldErrors.name = issue.message;
      continue;
    }

    if (issue.path[0] === "sessions" && typeof issue.path[1] === "number") {
      const sessionIndex = issue.path[1];
      const rawField = issue.path[2];
      let targetField: TemplateSessionErrorField | null = null;
      if (rawField === "dayOffset") {
        targetField = "dayOffset";
      } else if (rawField === "targetDistanceM") {
        targetField = "distanceKm";
      } else if (rawField === "targetPaceSPerKm") {
        targetField = "pace";
      } else if (rawField === "targetDurationS") {
        targetField = issue.code === "custom" ? "metrics" : "duration";
      }

      if (targetField) {
        fieldErrors.sessions ??= {};
        fieldErrors.sessions[sessionIndex] ??= {};
        fieldErrors.sessions[sessionIndex][targetField] ??= issue.message;
      }
    }
  }

  const hasFieldErrors =
    fieldErrors.name !== undefined || fieldErrors.sessions !== undefined;
  return new TrainingValidationError(
    message,
    hasFieldErrors ? fieldErrors : undefined,
  );
}

export class TrainingService {
  constructor(
    private readonly repo: TrainingRepository,
    private readonly notifier?: TrainingNotify
  ) {}

  // Re-checked here even when Server Actions call requireOrgRole, so the service enforces
  // club membership and role independently in unit tests and non-action callers.
  // Known limit (#238): role is checked before the repository transaction, so a concurrent
  // demotion or removal in the same millisecond lets the operation proceed.
  private async assertRole(
    orgId: string,
    actorId: string,
    tx?: Prisma.TransactionClient
  ): Promise<"manager" | "athlete"> {
    const role = await this.repo.findRole(orgId, actorId, tx);
    if (!role) {
      throw new TrainingNotFoundError();
    }
    return role;
  }

  // Known limit (#238): inside update/delete, notifying another Manager whose account is being
  // deleted at the same millisecond can deadlock (P2034) between training_templates and users
  // (created_by ON DELETE SET NULL), matching the lock order note in organization-repository.ts.
  private async notifyOtherManagers(
    orgId: string,
    actorId: string,
    templateId: string,
    type: TrainingTemplateManagerNotificationType,
    tx: Prisma.TransactionClient
  ): Promise<void> {
    if (!this.notifier) {
      return;
    }
    const otherManagers = await this.repo.findOtherManagerIds(orgId, actorId, tx);
    for (const userId of otherManagers) {
      await this.notifier(tx, {
        userId,
        type,
        payload: {
          orgId,
          templateId,
        },
      });
    }
  }

  async listTemplates(actorId: string, orgId: string): Promise<TrainingTemplateData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role === "manager") {
      return this.repo.listForManager(normalizedOrgId);
    }
    return this.repo.listForAthlete(normalizedOrgId, normalizedActorId);
  }

  async getTemplate(
    actorId: string,
    orgId: string,
    templateId: string
  ): Promise<TrainingTemplateData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedTemplateId = normalizeId(templateId);

    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    const template = await this.repo.findById(normalizedTemplateId);
    if (!template || normalizeId(template.orgId) !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }

    if (role === "athlete") {
      const visibleTemplates = await this.repo.listForAthlete(
        normalizedOrgId,
        normalizedActorId
      );
      const isVisible = visibleTemplates.some(
        (t) => normalizeId(t.id) === normalizedTemplateId
      );
      if (!isVisible) {
        throw new TrainingNotFoundError();
      }
    }

    return template;
  }

  async createTemplate(
    actorId: string,
    orgId: string,
    input: unknown
  ): Promise<TrainingTemplateData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    const parseResult = trainingTemplateSchema.safeParse(input);
    if (!parseResult.success) {
      throw buildTemplateValidationError(parseResult.error);
    }

    // Known limit (#238): concurrent club deletion can trigger P2003 on training_templates_org_id_fkey.
    return this.repo.create(
      {
        orgId: normalizedOrgId,
        name: parseResult.data.name,
        createdBy: normalizedActorId,
        sessions: parseResult.data.sessions,
      },
      (createdId, tx) =>
        this.notifyOtherManagers(
          normalizedOrgId,
          normalizedActorId,
          createdId,
          TRAINING_TEMPLATE_CREATED,
          tx
        )
    );
  }

  async updateTemplate(
    actorId: string,
    orgId: string,
    templateId: string,
    input: unknown
  ): Promise<TrainingTemplateData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedTemplateId = normalizeId(templateId);

    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    const parseResult = updateTrainingTemplateSchema.safeParse(input);
    if (!parseResult.success) {
      throw buildTemplateValidationError(parseResult.error);
    }

    // Existence and org ownership are checked inside repo.update under the row lock (FOR UPDATE).
    return this.repo.update(
      normalizedOrgId,
      normalizedTemplateId,
      {
        name: parseResult.data.name,
        sessions: parseResult.data.sessions,
      },
      (updatedId, tx) =>
        this.notifyOtherManagers(
          normalizedOrgId,
          normalizedActorId,
          updatedId,
          TRAINING_TEMPLATE_UPDATED,
          tx
        )
    );
  }

  async deleteTemplate(
    actorId: string,
    orgId: string,
    templateId: string
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedTemplateId = normalizeId(templateId);

    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    // Existence and org ownership are checked inside repo.delete under the row lock (FOR UPDATE).
    await this.repo.delete(normalizedOrgId, normalizedTemplateId, (deletedId, tx) =>
      this.notifyOtherManagers(
        normalizedOrgId,
        normalizedActorId,
        deletedId,
        TRAINING_TEMPLATE_DELETED,
        tx
      )
    );
  }

  // Decision (#238 row 10): to prevent accidental duplicate copies on double-click / concurrent
  // retries without adding a schema migration, the repository serializes assignments on the Group
  // row (FOR NO KEY UPDATE) and rejects with TrainingConflictError when the exact same template
  // already has all planned (scheduledAt, sessionType) copies in that group.
  //
  // Known limit (#238):
  // - because each assignment's startDate is not stored in a separate column, reassigning a
  //   periodic template (e.g. rodaje on dayOffset 0 and 7) on an intermediate startDate whose
  //   planned (scheduledAt, sessionType) signatures are all already covered by surrounding
  //   assignments (e.g. 2026-06-01 and 2026-06-15, then 2026-06-08) also raises TrainingConflictError.
  // - concurrent group membership edits in the same millisecond are out of scope.
  // - notifying group Athletes inside the transaction acquires FOR KEY SHARE on users(id); a
  //   concurrent account deletion (users FOR UPDATE) can fail with P2003 (notifications_user_id_fkey)
  //   or deadlock (40P01 / P2034) if that user created the template (created_by ON DELETE SET NULL).
  // - locking training_templates -> groups before inserting sessions (FOR KEY SHARE on organizations)
  //   is the inverse order of purgeExpiredOrganizations (organizations FOR UPDATE -> CASCADE), so a
  //   concurrent club purge in the same millisecond can deadlock (40P01 / P2034) or fail with P2003.
  async assignTemplateToGroup(
    actorId: string,
    orgId: string,
    input: unknown
  ): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);

    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    const parseResult = assignTrainingTemplateSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    return this.repo.assignTemplateToGroup(
      {
        orgId: normalizedOrgId,
        templateId: parseResult.data.templateId,
        groupId: parseResult.data.groupId,
        startDate: parseResult.data.startDate,
      },
      async (athleteIds, tx) => {
        if (!this.notifier) {
          return;
        }
        for (const userId of athleteIds) {
          await this.notifier(tx, {
            userId,
            type: TRAINING_TEMPLATE_ASSIGNED,
            payload: {
              orgId: normalizedOrgId,
              templateId: parseResult.data.templateId,
              groupId: parseResult.data.groupId,
            },
          });
        }
      }
    );
  }

  async getAthleteSchedule(
    actorId: string,
    orgId: string,
    athleteId?: string
  ): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const targetAthleteId =
      athleteId !== undefined ? normalizeId(athleteId) : normalizedActorId;

    const role = await this.assertRole(normalizedOrgId, normalizedActorId);

    if (role === "athlete") {
      if (targetAthleteId !== normalizedActorId) {
        throw new TrainingNotFoundError();
      }
    } else {
      const targetRole = await this.repo.findRole(
        normalizedOrgId,
        targetAthleteId
      );
      if (targetRole !== "athlete") {
        throw new TrainingNotFoundError();
      }
    }

    return this.repo.getAthleteSchedule(normalizedOrgId, targetAthleteId);
  }

  async listClubSessions(
    actorId: string,
    orgId: string
  ): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }
    return this.repo.listClubSessions(normalizedOrgId);
  }

  private async notifySessionMutation(
    orgId: string,
    target: TrainingSessionMutationTarget,
    event: "updated" | "deleted",
    tx: Prisma.TransactionClient
  ): Promise<void> {
    if (!this.notifier || target.kind === "group_orphan") {
      return;
    }

    if (target.kind === "customized") {
      const type =
        event === "updated"
          ? CUSTOMIZED_SESSION_UPDATED
          : CUSTOMIZED_SESSION_DELETED;
      await this.notifier(tx, {
        userId: target.athleteId,
        type,
        payload: {
          orgId,
          sessionId: target.sessionId,
          athleteId: target.athleteId,
        },
      });
      return;
    }

    const type =
      event === "updated"
        ? TRAINING_SESSION_UPDATED
        : TRAINING_SESSION_DELETED;
    for (const userId of target.athleteIds) {
      await this.notifier(tx, {
        userId,
        type,
        payload: {
          orgId,
          sessionId: target.sessionId,
          groupId: target.groupId,
        },
      });
    }
  }

  // Known limit (#238):
  // - concurrent membership removal or group membership edits in the same millisecond
  //   are independent events and out of scope.
  // - notifying the target Athlete inside the transaction acquires FOR KEY SHARE on
  //   users(id); a concurrent account deletion or club purge can fail with P2003 / 40P01.
  // - direct Customized Sessions (customizesSessionId: null) allow multiple sessions on
  //   the same day; accidental double-clicks are handled in UI (rule 1 of #238).
  async createCustomizedSession(
    actorId: string,
    orgId: string,
    input: unknown
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    const parseResult = createCustomizedSessionSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    const data = parseResult.data;
    return this.repo.createCustomizedSession(
      {
        orgId: normalizedOrgId,
        athleteId: data.athleteId,
        customizesSessionId: data.customizesSessionId,
        sessionType: data.sessionType,
        scheduledAt: data.scheduledAt,
        targetDistanceM: data.targetDistanceM,
        targetDurationS: data.targetDurationS,
        targetPaceSPerKm: data.targetPaceSPerKm,
      },
      async (sessionId, tx) => {
        if (!this.notifier) {
          return;
        }
        await this.notifier(tx, {
          userId: data.athleteId,
          type: CUSTOMIZED_SESSION_CREATED,
          payload: {
            orgId: normalizedOrgId,
            sessionId,
            athleteId: data.athleteId,
          },
        });
      }
    );
  }

  // Known limit (#238): concurrent group membership edits, account deletions, or club
  // purges in the same millisecond as a Manager session edit can race on FK locks.
  async updateManagerSession(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    const parseResult = updateManagerSessionSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    return this.repo.updateManagerSession(
      normalizedOrgId,
      normalizedSessionId,
      parseResult.data,
      (target, tx) =>
        this.notifySessionMutation(normalizedOrgId, target, "updated", tx)
    );
  }

  // Known limit (#238): concurrent group membership edits, account deletions, or club
  // purges in the same millisecond as a Manager session delete can race on FK locks.
  async deleteManagerSession(
    actorId: string,
    orgId: string,
    sessionId: string
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "manager") {
      throw new TrainingForbiddenError();
    }

    await this.repo.deleteManagerSession(
      normalizedOrgId,
      normalizedSessionId,
      (target, tx) =>
        this.notifySessionMutation(normalizedOrgId, target, "deleted", tx)
    );
  }

  // Known limit (#238):
  // - multiple Free Sessions on the same day are valid, so accidental double-clicks are
  //   prevented in UI (rule 1 of #238) rather than a DB unique index.
  // - concurrent club expulsion, role change, account deletion, or club purge in the same
  //   millisecond are independent events and out of scope.
  async createFreeSession(
    actorId: string,
    orgId: string,
    input: unknown,
    tx?: Prisma.TransactionClient
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId, tx);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    const parseResult = createFreeSessionSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    const data = parseResult.data;
    return this.repo.createFreeSession(
      {
        orgId: normalizedOrgId,
        athleteId: normalizedActorId,
        sessionType: data.sessionType,
        scheduledAt: data.scheduledAt,
        targetDistanceM: data.targetDistanceM,
        targetDurationS: data.targetDurationS,
        targetPaceSPerKm: data.targetPaceSPerKm,
      },
      tx
    );
  }

  // Known limit (#238): concurrent club expulsion, role change, account deletion, or club
  // purge in the same millisecond as a Free Session edit are independent events.
  async updateFreeSession(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    const parseResult = updateFreeSessionSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    return this.repo.updateFreeSession(
      normalizedOrgId,
      normalizedActorId,
      normalizedSessionId,
      parseResult.data
    );
  }

  // Known limit (#238): concurrent club expulsion, role change, account deletion, or club
  // purge in the same millisecond as a Free Session delete are independent events.
  async deleteFreeSession(
    actorId: string,
    orgId: string,
    sessionId: string
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    await this.repo.deleteFreeSession(
      normalizedOrgId,
      normalizedActorId,
      normalizedSessionId
    );
  }

  // Known limit (#238):
  // - concurrent club expulsion, role change, or group removal in the same millisecond
  //   are independent events and out of scope.
  // - duplicate submits on the same (sessionId, athleteId) are guarded by the DB unique
  //   index and return TrainingConflictError (SESSION_LOG_ALREADY_EXISTS, #238 row 11).
  async createSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<SessionLogData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    const parseResult = createSessionLogSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    const data = parseResult.data;
    return this.repo.createSessionLog({
      orgId: normalizedOrgId,
      sessionId: normalizedSessionId,
      athleteId: normalizedActorId,
      completed: data.completed,
      rpe: data.rpe,
      distanceM: data.distanceM,
      durationS: data.durationS,
      performedAt: data.performedAt,
      extra: normalizeSessionLogExtra(data.extra),
      grantHealthConsent: data.grantHealthConsent,
    });
  }

  // Known limit (#238): concurrent club expulsion or role change in the same millisecond
  // as a SessionLog edit are independent events.
  async updateSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<SessionLogData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    const parseResult = updateSessionLogSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    const data = parseResult.data;
    return this.repo.updateSessionLog(
      normalizedOrgId,
      normalizedActorId,
      normalizedSessionId,
      {
        ...(data.completed !== undefined ? { completed: data.completed } : {}),
        ...(data.rpe !== undefined ? { rpe: data.rpe } : {}),
        ...(data.distanceM !== undefined ? { distanceM: data.distanceM } : {}),
        ...(data.durationS !== undefined ? { durationS: data.durationS } : {}),
        ...(data.performedAt !== undefined
          ? { performedAt: data.performedAt }
          : {}),
        ...(data.extra !== undefined
          ? { extra: normalizeSessionLogExtra(data.extra) }
          : {}),
        ...(data.grantHealthConsent !== undefined
          ? { grantHealthConsent: data.grantHealthConsent }
          : {}),
      }
    );
  }

  // Known limit (#238): concurrent club expulsion or role change in the same millisecond
  // as a SessionLog delete are independent events.
  async deleteSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    await this.repo.deleteSessionLog(
      normalizedOrgId,
      normalizedActorId,
      normalizedSessionId
    );
  }

  // Known limit (#238):
  // - multiple Free Sessions on the same day are valid, so accidental double-clicks are
  //   prevented in UI (rule 1 of #238) rather than a DB unique index.
  // - concurrent club expulsion, role change, account deletion, or club purge in the same
  //   millisecond are independent events and out of scope.
  async createFreeSessionWithLog(
    actorId: string,
    orgId: string,
    input: unknown
  ): Promise<FreeSessionWithLogData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);
    if (role !== "athlete") {
      throw new TrainingForbiddenError();
    }

    const parseResult = createFreeSessionWithLogSchema.safeParse(input);
    if (!parseResult.success) {
      const message = parseResult.error.issues[0]?.message ?? "Datos inválidos";
      throw new TrainingValidationError(message);
    }

    const data = parseResult.data;
    return this.repo.createFreeSessionWithLog({
      orgId: normalizedOrgId,
      athleteId: normalizedActorId,
      session: {
        sessionType: data.sessionType,
        scheduledAt: data.scheduledAt,
        targetDistanceM: data.targetDistanceM,
        targetDurationS: data.targetDurationS,
        targetPaceSPerKm: data.targetPaceSPerKm,
      },
      log: {
        completed: data.completed,
        rpe: data.rpe,
        distanceM: data.distanceM,
        durationS: data.durationS,
        performedAt: data.performedAt,
        extra: normalizeSessionLogExtra(data.extra),
        grantHealthConsent: data.grantHealthConsent,
      },
    });
  }
}
