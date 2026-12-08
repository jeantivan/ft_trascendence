"use server";

import { forbidden, notFound } from "next/navigation";
import { calculateVolumeTrend } from "@/lib/analytics/volume-trend";
import { recordAudits } from "@/lib/gdpr/audit";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import type { OrgRole } from "@/lib/permissions/org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { notify } from "@/lib/notifications/notify";
import { trainingRepository } from "./prisma-training-repository";
import { TrainingService } from "./training-service";
import {
  HealthConsentRequiredError,
  TrainingConflictError,
  TrainingForbiddenError,
  TrainingNotFoundError,
  TrainingValidationError,
  type TemplateValidationFieldErrors,
  type TrainingActionErrorCode,
} from "./errors";
import type {
  FreeSessionWithLogWriteResult,
  SessionLogData,
  SessionLogWriteResult,
  TrainingSessionData,
  TrainingTemplateData,
} from "./types";

export type ActionResult<T = void> =
  | { success: true; data: T }
  | {
      success: false;
      error: string;
      code?: TrainingActionErrorCode;
      fieldErrors?: TemplateValidationFieldErrors;
    };

const trainingService = new TrainingService(trainingRepository, notify, {
  calculateVolumeTrend,
  recordAudits,
});

// Translates domain errors into Next.js HTTP signals or form validation results;
// requireOrgRole must still be called outside this wrapper in every action.
async function runTrainingAction<T>(
  operation: () => Promise<T>
): Promise<ActionResult<T>> {
  try {
    return { success: true, data: await operation() };
  } catch (error) {
    if (error instanceof TrainingNotFoundError) {
      notFound();
    }
    if (error instanceof TrainingForbiddenError) {
      forbidden();
    }
    if (error instanceof HealthConsentRequiredError) {
      return { success: false, error: error.message, code: error.code };
    }
    if (error instanceof TrainingConflictError) {
      return error.code !== undefined
        ? { success: false, error: error.message, code: error.code }
        : { success: false, error: error.message };
    }
    if (error instanceof TrainingValidationError) {
      return error.fieldErrors
        ? { success: false, error: error.message, fieldErrors: error.fieldErrors }
        : { success: false, error: error.message };
    }
    throw error;
  }
}

export async function listTrainingTemplatesAction(
  orgId: string
): Promise<ActionResult<TrainingTemplateData[]>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.read"]);
  return runTrainingAction(() => trainingService.listTemplates(user.id, orgId));
}

export async function getTrainingTemplateAction(
  orgId: string,
  templateId: string
): Promise<ActionResult<TrainingTemplateData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.read"]);
  return runTrainingAction(() =>
    trainingService.getTemplate(user.id, orgId, templateId)
  );
}

export async function createTrainingTemplateAction(
  orgId: string,
  input: unknown
): Promise<ActionResult<TrainingTemplateData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.write"]);
  return runTrainingAction(() =>
    trainingService.createTemplate(user.id, orgId, input)
  );
}

export async function updateTrainingTemplateAction(
  orgId: string,
  templateId: string,
  input: unknown
): Promise<ActionResult<TrainingTemplateData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.write"]);
  return runTrainingAction(() =>
    trainingService.updateTemplate(user.id, orgId, templateId, input)
  );
}

export async function deleteTrainingTemplateAction(
  orgId: string,
  templateId: string
): Promise<ActionResult<void>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.write"]);
  return runTrainingAction(() =>
    trainingService.deleteTemplate(user.id, orgId, templateId)
  );
}

export async function assignTrainingTemplateAction(
  orgId: string,
  input: unknown
): Promise<ActionResult<TrainingSessionData[]>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.write"]);
  return runTrainingAction(() =>
    trainingService.assignTemplateToGroup(user.id, orgId, input)
  );
}

// Both schedule queries return template/customized ("session.read") and free
// ("freeSession.read") sessions, so access requires a role present in both rows.
// Kept unexported because "use server" files may only export async functions.
const freeSessionReadRoles: readonly OrgRole[] = ORG_ROLES["freeSession.read"];
const SCHEDULE_READ_ROLES: readonly OrgRole[] = ORG_ROLES[
  "session.read"
].filter((role) => freeSessionReadRoles.includes(role));

export async function getAthleteScheduleAction(
  orgId: string,
  athleteId?: string
): Promise<ActionResult<TrainingSessionData[]>> {
  const { user } = await requireOrgRole(orgId, SCHEDULE_READ_ROLES);
  return runTrainingAction(() =>
    trainingService.getAthleteSchedule(user.id, orgId, athleteId)
  );
}

export async function listClubSessionsAction(
  orgId: string
): Promise<ActionResult<TrainingSessionData[]>> {
  const { user } = await requireOrgRole(orgId, SCHEDULE_READ_ROLES);
  return runTrainingAction(() =>
    trainingService.listClubSessions(user.id, orgId)
  );
}

export async function createCustomizedSessionAction(
  orgId: string,
  input: unknown
): Promise<ActionResult<TrainingSessionData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["session.write"]);
  return runTrainingAction(() =>
    trainingService.createCustomizedSession(user.id, orgId, input)
  );
}

export async function updateManagerSessionAction(
  orgId: string,
  sessionId: string,
  input: unknown
): Promise<ActionResult<TrainingSessionData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["session.write"]);
  return runTrainingAction(() =>
    trainingService.updateManagerSession(user.id, orgId, sessionId, input)
  );
}

export async function deleteManagerSessionAction(
  orgId: string,
  sessionId: string
): Promise<ActionResult<void>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["session.write"]);
  return runTrainingAction(() =>
    trainingService.deleteManagerSession(user.id, orgId, sessionId)
  );
}

export async function createFreeSessionAction(
  orgId: string,
  input: unknown
): Promise<ActionResult<TrainingSessionData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["freeSession.write"]);
  return runTrainingAction(() =>
    trainingService.createFreeSession(user.id, orgId, input)
  );
}

export async function updateFreeSessionAction(
  orgId: string,
  sessionId: string,
  input: unknown
): Promise<ActionResult<TrainingSessionData>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["freeSession.write"]);
  return runTrainingAction(() =>
    trainingService.updateFreeSession(user.id, orgId, sessionId, input)
  );
}

export async function deleteFreeSessionAction(
  orgId: string,
  sessionId: string
): Promise<ActionResult<void>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["freeSession.write"]);
  return runTrainingAction(() =>
    trainingService.deleteFreeSession(user.id, orgId, sessionId)
  );
}

export async function createSessionLogAction(
  orgId: string,
  sessionId: string,
  input: unknown
): Promise<ActionResult<SessionLogWriteResult>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.write"]
  );
  return runTrainingAction(() =>
    trainingService.createSessionLog(user.id, orgId, sessionId, input)
  );
}

export async function updateSessionLogAction(
  orgId: string,
  sessionId: string,
  input: unknown
): Promise<ActionResult<SessionLogWriteResult>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.write"]
  );
  return runTrainingAction(() =>
    trainingService.updateSessionLog(user.id, orgId, sessionId, input)
  );
}

export async function deleteSessionLogAction(
  orgId: string,
  sessionId: string
): Promise<ActionResult<void>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.write"]
  );
  return runTrainingAction(() =>
    trainingService.deleteSessionLog(user.id, orgId, sessionId)
  );
}

// Creating a Free Session + SessionLog in one step writes both entities, so access
// requires a role present in both rows of ORG_ROLES.
const sessionMetricsWriteRoles: readonly OrgRole[] =
  ORG_ROLES["sessionMetrics.write"];
const FREE_SESSION_WITH_LOG_WRITE_ROLES: readonly OrgRole[] = ORG_ROLES[
  "freeSession.write"
].filter((role) => sessionMetricsWriteRoles.includes(role));

export async function createFreeSessionWithLogAction(
  orgId: string,
  input: unknown
): Promise<ActionResult<FreeSessionWithLogWriteResult>> {
  const { user } = await requireOrgRole(orgId, FREE_SESSION_WITH_LOG_WRITE_ROLES);
  return runTrainingAction(() =>
    trainingService.createFreeSessionWithLog(user.id, orgId, input)
  );
}

// Club-scoped SessionLog reads (active Manager or Athlete). Ex-members without an active
// club membership read their own historical logs via getOwnSessionLogAction / listOwnSessionLogsAction (#2).
export async function getSessionLogAction(
  orgId: string,
  sessionId: string,
  athleteId?: string
): Promise<ActionResult<SessionLogData | null>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.read"]
  );
  return runTrainingAction(() =>
    trainingService.getSessionLog(user.id, orgId, sessionId, athleteId)
  );
}

export async function listSessionLogsForSessionAction(
  orgId: string,
  sessionId: string,
  limit?: number
): Promise<ActionResult<SessionLogData[]>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.read"]
  );
  return runTrainingAction(() =>
    trainingService.listSessionLogsForSession(user.id, orgId, sessionId, limit)
  );
}

export async function listAthleteSessionLogsAction(
  orgId: string,
  athleteId?: string,
  limit?: number
): Promise<ActionResult<SessionLogData[]>> {
  const { user } = await requireOrgRole(
    orgId,
    ORG_ROLES["sessionMetrics.read"]
  );
  return runTrainingAction(() =>
    trainingService.listAthleteSessionLogs(user.id, orgId, athleteId, limit)
  );
}

// Own historical SessionLogs: accessible even after leaving a club ("Usuario sin club", #2).
// Always scoped to the authenticated user; never accepts another athleteId and never writes AuditLog.
export async function getOwnSessionLogAction(
  orgId: string,
  sessionId: string
): Promise<ActionResult<SessionLogData>> {
  const user = await requireAuth();
  return runTrainingAction(() =>
    trainingService.getOwnSessionLog(user.id, orgId, sessionId)
  );
}

export async function listOwnSessionLogsAction(
  orgId?: string,
  limit?: number
): Promise<ActionResult<SessionLogData[]>> {
  const user = await requireAuth();
  return runTrainingAction(() =>
    trainingService.listOwnSessionLogs(user.id, orgId, limit)
  );
}
