import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { isAboveVolumeAlertThreshold } from "@/lib/analytics/volume-trend";
import type { AuditEntry } from "@/lib/gdpr/audit";
import { normalizeId } from "@/lib/org/schemas";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";
import {
  assignTrainingTemplateSchema,
  createCustomizedSessionSchema,
  createFreeSessionSchema,
  createFreeSessionWithLogSchema,
  createSessionLogSchema,
  hasSessionLogHealthData,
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
  MAX_SESSION_LOG_LIST_LIMIT,
  SESSION_LOG_CREATED,
  SESSION_LOG_DELETED,
  SESSION_LOG_UPDATED,
  TRAINING_SESSION_DELETED,
  TRAINING_SESSION_UPDATED,
  TRAINING_TEMPLATE_ASSIGNED,
  TRAINING_TEMPLATE_CREATED,
  TRAINING_TEMPLATE_DELETED,
  TRAINING_TEMPLATE_UPDATED,
  VOLUME_ALERT,
  type FreeSessionWithLogWriteResult,
  type SessionLogAuditRecorder,
  type SessionLogData,
  type SessionLogPreviousVolumeState,
  type SessionLogReadCallback,
  type SessionLogWriteResult,
  type TrainingNotify,
  type TrainingRealtimePublisher,
  type TrainingRepository,
  type TrainingSessionData,
  type TrainingSessionMutationTarget,
  type TrainingTemplateData,
  type TrainingTemplateManagerNotificationType,
  type VolumeTrend,
  type VolumeTrendCalculator,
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

const sessionLogListLimitSchema = z
  .number()
  .int("El límite debe ser un número entero")
  .min(1, "El límite debe ser al menos 1")
  .max(
    MAX_SESSION_LOG_LIST_LIMIT,
    `El límite no puede superar ${MAX_SESSION_LOG_LIST_LIMIT}`
  );

function parseSessionLogListLimit(limit?: number): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  const result = sessionLogListLimitSchema.safeParse(limit);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? "Límite inválido";
    throw new TrainingValidationError(message);
  }
  return result.data;
}

function didCrossVolumeAlertThreshold(params: {
  afterTrend: VolumeTrend;
  log: SessionLogData;
  previous?: SessionLogPreviousVolumeState;
  beforeTrendForMovedWeek?: VolumeTrend | null;
}): boolean {
  const { afterTrend, log, previous, beforeTrendForMovedWeek } = params;
  if (!afterTrend.volumeAlertTriggered) {
    return false;
  }

  const nextDistanceM = log.distanceM ?? 0;
  if (previous === undefined) {
    const beforeCurrentMeters = Math.max(
      0,
      afterTrend.currentWeekMeters - nextDistanceM
    );
    return !isAboveVolumeAlertThreshold(
      beforeCurrentMeters,
      afterTrend.previousWeekMeters
    );
  }

  const volumeStateChanged =
    previous.completed !== log.completed ||
    previous.distanceM !== log.distanceM ||
    previous.performedAt.getTime() !== log.performedAt.getTime();
  if (!volumeStateChanged) {
    return false;
  }

  if (beforeTrendForMovedWeek !== null && beforeTrendForMovedWeek !== undefined) {
    return !beforeTrendForMovedWeek.volumeAlertTriggered;
  }

  const previousContribution =
    previous.completed &&
    previous.distanceM !== null &&
    previous.distanceM > 0
      ? previous.distanceM
      : 0;
  const beforeCurrentMeters = Math.max(
    0,
    afterTrend.currentWeekMeters - nextDistanceM + previousContribution
  );
  return !isAboveVolumeAlertThreshold(
    beforeCurrentMeters,
    afterTrend.previousWeekMeters
  );
}

export interface TrainingServiceDependencies {
  calculateVolumeTrend?: VolumeTrendCalculator;
  recordAudits?: SessionLogAuditRecorder;
  publishEvent?: TrainingRealtimePublisher;
}

export class TrainingService {
  private readonly calculateVolumeTrendFn?: VolumeTrendCalculator;
  private readonly recordAuditsFn?: SessionLogAuditRecorder;
  private readonly publishEventFn: TrainingRealtimePublisher;

  constructor(
    private readonly repo: TrainingRepository,
    private readonly notifier?: TrainingNotify,
    deps?: TrainingServiceDependencies
  ) {
    this.calculateVolumeTrendFn = deps?.calculateVolumeTrend;
    this.recordAuditsFn = deps?.recordAudits;
    this.publishEventFn = deps?.publishEvent ?? publish;
  }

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
      parseResult.data,
      async (updated, tx) => {
        await this.publishEventFn(tx, ANALYTICS_UPDATED_CHANNEL, {
          orgId: normalizedOrgId,
          athleteId: normalizedActorId,
          sessionId: updated.sessionId,
        });
      }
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
      normalizedSessionId,
      (deleted, tx) =>
        this.notifySessionLogDeleted(
          normalizedOrgId,
          normalizedActorId,
          deleted,
          tx
        )
    );
  }

  private requireVolumeTrendCalculator(): VolumeTrendCalculator {
    if (!this.calculateVolumeTrendFn) {
      throw new Error(
        "TrainingService requires calculateVolumeTrend dependency for SessionLog volume evaluation"
      );
    }
    return this.calculateVolumeTrendFn;
  }

  private async handleSessionLogAfterWrite(params: {
    orgId: string;
    log: SessionLogData;
    mutationType: typeof SESSION_LOG_CREATED | typeof SESSION_LOG_UPDATED;
    previous?: SessionLogPreviousVolumeState;
    beforeTrendForMovedWeek?: VolumeTrend | null;
    healthConsentGranted?: boolean;
    tx: Prisma.TransactionClient;
  }): Promise<{ volumeTrend: VolumeTrend | null; volumeAlertCrossed: boolean }> {
    const {
      orgId,
      log,
      mutationType,
      previous,
      beforeTrendForMovedWeek,
      healthConsentGranted,
      tx,
    } = params;
    const payload = {
      orgId,
      sessionId: log.sessionId,
      sessionLogId: log.id,
      athleteId: log.athleteId,
    };

    let volumeTrend: VolumeTrend | null = null;
    let volumeAlertCrossed = false;
    if (log.completed && log.distanceM !== null && log.distanceM > 0) {
      const calculateTrend = this.requireVolumeTrendCalculator();
      volumeTrend = await calculateTrend(
        log.athleteId,
        log.performedAt,
        orgId,
        tx
      );
      volumeAlertCrossed = didCrossVolumeAlertThreshold({
        afterTrend: volumeTrend,
        log,
        previous,
        beforeTrendForMovedWeek,
      });
    }

    if (this.notifier) {
      const managerIds = await this.repo.findManagerIds(orgId, tx);
      for (const managerId of managerIds) {
        await this.notifier(tx, {
          userId: managerId,
          type: mutationType,
          payload,
        });
      }

      if (volumeAlertCrossed) {
        await this.notifier(tx, {
          userId: log.athleteId,
          type: VOLUME_ALERT,
          payload,
        });
        for (const managerId of managerIds) {
          await this.notifier(tx, {
            userId: managerId,
            type: VOLUME_ALERT,
            payload,
          });
        }
      }
    }

    await this.publishEventFn(tx, ANALYTICS_UPDATED_CHANNEL, {
      orgId,
      athleteId: log.athleteId,
      sessionId: log.sessionId,
    });

    if (healthConsentGranted) {
      await this.publishEventFn(tx, HEALTH_CONSENT_UPDATED_CHANNEL, {
        athleteId: log.athleteId,
      });
    }

    return { volumeTrend, volumeAlertCrossed };
  }

  private async notifySessionLogDeleted(
    orgId: string,
    athleteId: string,
    deleted: { sessionLogId: string; sessionId: string },
    tx: Prisma.TransactionClient
  ): Promise<void> {
    if (this.notifier) {
      const managerIds = await this.repo.findManagerIds(orgId, tx);
      const payload = {
        orgId,
        sessionId: deleted.sessionId,
        sessionLogId: deleted.sessionLogId,
        athleteId,
      };
      for (const managerId of managerIds) {
        await this.notifier(tx, {
          userId: managerId,
          type: SESSION_LOG_DELETED,
          payload,
        });
      }
    }

    await this.publishEventFn(tx, ANALYTICS_UPDATED_CHANNEL, {
      orgId,
      athleteId,
      sessionId: deleted.sessionId,
    });
  }

  private makeManagerReadAuditor(
    orgId: string,
    managerId: string
  ): SessionLogReadCallback {
    return (logs, tx) =>
      this.auditManagerSessionLogRead(orgId, managerId, logs, tx);
  }

  private async auditManagerSessionLogRead(
    orgId: string,
    managerId: string,
    logs: SessionLogData[],
    tx: Prisma.TransactionClient
  ): Promise<void> {
    if (!this.recordAuditsFn) {
      throw new Error(
        "TrainingService requires recordAudits dependency to audit Manager SessionLog reads"
      );
    }

    // Re-verify Manager role inside the same transaction as the read and audit write.
    const currentRole = await this.repo.findRole(orgId, managerId, tx);
    if (currentRole === null) {
      throw new TrainingNotFoundError();
    }
    if (currentRole !== "manager") {
      throw new TrainingForbiddenError();
    }

    const entries: AuditEntry[] = [];
    for (const log of logs) {
      if (!hasSessionLogHealthData(log)) {
        continue;
      }
      entries.push({
        actorId: managerId,
        actorRole: "manager",
        subjectId: log.athleteId,
        action: "read",
        resource: "session_log",
        resourceId: log.id,
      });
    }

    if (entries.length > 0) {
      await this.recordAuditsFn(tx, entries);
    }
  }

  // Known limit (#238):
  // - concurrent club expulsion, role change, or group removal in the same millisecond
  //   as a SessionLog creation are independent events and out of scope.
  // - notifying club Managers inside the transaction acquires FOR KEY SHARE on users(managerId);
  //   a concurrent Manager account deletion in the same millisecond can fail with P2003 / 40P01.
  async createSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<SessionLogWriteResult> {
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
    let volumeResult: {
      volumeTrend: VolumeTrend | null;
      volumeAlertCrossed: boolean;
    } = { volumeTrend: null, volumeAlertCrossed: false };

    const log = await this.repo.createSessionLog(
      {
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
      },
      async (createdLog, tx, meta) => {
        volumeResult = await this.handleSessionLogAfterWrite({
          orgId: normalizedOrgId,
          log: createdLog,
          mutationType: SESSION_LOG_CREATED,
          healthConsentGranted: meta?.healthConsentGranted,
          tx,
        });
      }
    );

    return {
      log,
      volumeTrend: volumeResult.volumeTrend,
      volumeAlertCrossed: volumeResult.volumeAlertCrossed,
    };
  }

  // Known limit (#238):
  // - concurrent club expulsion or role change in the same millisecond as a SessionLog edit
  //   are independent events.
  // - notifying club Managers inside the transaction acquires FOR KEY SHARE on users(managerId);
  //   a concurrent Manager account deletion in the same millisecond can fail with P2003 / 40P01.
  async updateSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string,
    input: unknown
  ): Promise<SessionLogWriteResult> {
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
    let beforeTrendForMovedWeek: VolumeTrend | null = null;
    let volumeResult: {
      volumeTrend: VolumeTrend | null;
      volumeAlertCrossed: boolean;
    } = { volumeTrend: null, volumeAlertCrossed: false };

    const log = await this.repo.updateSessionLog(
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
      },
      async (updatedLog, tx, previous, meta) => {
        volumeResult = await this.handleSessionLogAfterWrite({
          orgId: normalizedOrgId,
          log: updatedLog,
          mutationType: SESSION_LOG_UPDATED,
          previous,
          beforeTrendForMovedWeek,
          healthConsentGranted: meta?.healthConsentGranted,
          tx,
        });
      },
      async (next, previous, tx) => {
        if (
          next.completed &&
          next.distanceM !== null &&
          next.distanceM > 0 &&
          next.performedAt.getTime() !== previous.performedAt.getTime()
        ) {
          const calculateTrend = this.requireVolumeTrendCalculator();
          beforeTrendForMovedWeek = await calculateTrend(
            next.athleteId,
            next.performedAt,
            normalizedOrgId,
            tx
          );
        }
      }
    );

    return {
      log,
      volumeTrend: volumeResult.volumeTrend,
      volumeAlertCrossed: volumeResult.volumeAlertCrossed,
    };
  }

  // Known limit (#238):
  // - concurrent club expulsion or role change in the same millisecond as a SessionLog delete
  //   are independent events.
  // - notifying club Managers inside the transaction acquires FOR KEY SHARE on users(managerId);
  //   a concurrent Manager account deletion in the same millisecond can fail with P2003 / 40P01.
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
      normalizedSessionId,
      (deleted, tx) =>
        this.notifySessionLogDeleted(
          normalizedOrgId,
          normalizedActorId,
          deleted,
          tx
        )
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
  ): Promise<FreeSessionWithLogWriteResult> {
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
    let volumeResult: {
      volumeTrend: VolumeTrend | null;
      volumeAlertCrossed: boolean;
    } = { volumeTrend: null, volumeAlertCrossed: false };

    const result = await this.repo.createFreeSessionWithLog(
      {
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
      },
      async (createdLog, tx, meta) => {
        volumeResult = await this.handleSessionLogAfterWrite({
          orgId: normalizedOrgId,
          log: createdLog,
          mutationType: SESSION_LOG_CREATED,
          healthConsentGranted: meta?.healthConsentGranted,
          tx,
        });
      }
    );

    return {
      ...result,
      volumeTrend: volumeResult.volumeTrend,
      volumeAlertCrossed: volumeResult.volumeAlertCrossed,
    };
  }

  async getSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string,
    athleteId?: string
  ): Promise<SessionLogData | null> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const normalizedTargetAthleteId =
      athleteId !== undefined ? normalizeId(athleteId) : undefined;

    const role = await this.repo.findRole(normalizedOrgId, normalizedActorId);

    if (role === "manager") {
      return this.repo.getSessionLogForManager(
        {
          orgId: normalizedOrgId,
          sessionId: normalizedSessionId,
          athleteId: normalizedTargetAthleteId,
        },
        this.makeManagerReadAuditor(normalizedOrgId, normalizedActorId)
      );
    }

    if (
      normalizedTargetAthleteId !== undefined &&
      normalizedTargetAthleteId !== normalizedActorId
    ) {
      throw new TrainingNotFoundError();
    }

    if (role === "athlete") {
      return this.repo.getSessionLogForAthlete({
        orgId: normalizedOrgId,
        athleteId: normalizedActorId,
        sessionId: normalizedSessionId,
      });
    }

    // Ex-member reading their own historical SessionLog (#2): allowed without writing audit_log,
    // while strangers/Admins without a log of their own still get 404 (anti-enumeration).
    return this.getOwnSessionLog(
      normalizedActorId,
      normalizedOrgId,
      normalizedSessionId
    );
  }

  async listSessionLogsForSession(
    actorId: string,
    orgId: string,
    sessionId: string,
    limit?: number
  ): Promise<SessionLogData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const normalizedSessionId = normalizeId(sessionId);
    const parsedLimit = parseSessionLogListLimit(limit);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);

    if (role === "manager") {
      return this.repo.listSessionLogsForSessionForManager(
        {
          orgId: normalizedOrgId,
          sessionId: normalizedSessionId,
          limit: parsedLimit,
        },
        this.makeManagerReadAuditor(normalizedOrgId, normalizedActorId)
      );
    }

    const ownLog = await this.repo.getSessionLogForAthlete({
      orgId: normalizedOrgId,
      athleteId: normalizedActorId,
      sessionId: normalizedSessionId,
    });
    return ownLog ? [ownLog] : [];
  }

  async listAthleteSessionLogs(
    actorId: string,
    orgId: string,
    athleteId?: string,
    limit?: number
  ): Promise<SessionLogData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedActorId = normalizeId(actorId);
    const parsedLimit = parseSessionLogListLimit(limit);
    const role = await this.assertRole(normalizedOrgId, normalizedActorId);

    if (role === "manager") {
      if (athleteId === undefined) {
        throw new TrainingValidationError(
          "Debes indicar el Athlete para consultar sus registros"
        );
      }
      return this.repo.listAthleteSessionLogsForManager(
        {
          orgId: normalizedOrgId,
          athleteId: normalizeId(athleteId),
          limit: parsedLimit,
        },
        this.makeManagerReadAuditor(normalizedOrgId, normalizedActorId)
      );
    }

    const targetAthleteId =
      athleteId !== undefined ? normalizeId(athleteId) : normalizedActorId;
    if (targetAthleteId !== normalizedActorId) {
      throw new TrainingNotFoundError();
    }
    return this.repo.listOwnSessionLogs({
      athleteId: normalizedActorId,
      orgId: normalizedOrgId,
      limit: parsedLimit,
    });
  }

  async getOwnSessionLog(
    actorId: string,
    orgId: string,
    sessionId: string
  ): Promise<SessionLogData> {
    const normalizedActorId = normalizeId(actorId);
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);
    const ownLog = await this.repo.getOwnSessionLog({
      orgId: normalizedOrgId,
      athleteId: normalizedActorId,
      sessionId: normalizedSessionId,
    });
    if (!ownLog) {
      throw new TrainingNotFoundError();
    }
    return ownLog;
  }

  async listOwnSessionLogs(
    actorId: string,
    orgId?: string,
    limit?: number
  ): Promise<SessionLogData[]> {
    const normalizedActorId = normalizeId(actorId);
    const normalizedOrgId = orgId !== undefined ? normalizeId(orgId) : undefined;
    const parsedLimit = parseSessionLogListLimit(limit);
    return this.repo.listOwnSessionLogs({
      athleteId: normalizedActorId,
      orgId: normalizedOrgId,
      limit: parsedLimit,
    });
  }
}
