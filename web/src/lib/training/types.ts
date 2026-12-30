import type {
  Prisma,
  SessionOrigin,
  SessionType,
  MembershipRole,
} from "@/generated/prisma/client";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import type { AuditEntry } from "@/lib/gdpr/audit";
import type { RealtimeEvent } from "@/lib/realtime/hub";
import type { RpeValue } from "./rpe";
import type { SessionLogExtra } from "./schemas";

export type { VolumeTrend };

export interface TemplateSessionData {
  sessionType: SessionType;
  dayOffset: number;
  position: number;
  targetDistanceM?: number | null;
  targetDurationS?: number | null;
  targetPaceSPerKm?: number | null;
}

export interface TrainingTemplateData {
  id: string;
  orgId: string;
  name: string;
  createdBy: string | null;
  sessions: TemplateSessionData[];
}

export interface CreateTrainingTemplateInput {
  orgId: string;
  name: string;
  createdBy: string;
  sessions: Omit<TemplateSessionData, "position">[];
}

export interface UpdateTrainingTemplateInput {
  name?: string;
  sessions?: Omit<TemplateSessionData, "position">[];
}

export interface TrainingSessionData {
  id: string;
  orgId: string;
  origin: SessionOrigin;
  sessionType: SessionType;
  targetDistanceM: number | null;
  targetDurationS: number | null;
  targetPaceSPerKm: number | null;
  scheduledAt: Date;
  groupId: string | null;
  athleteId: string | null;
  sourceTemplateId: string | null;
  customizesSessionId: string | null;
}

export interface AssignTrainingTemplateInput {
  orgId: string;
  templateId: string;
  groupId: string;
  startDate: string;
}

export interface CreateCustomizedSessionInput {
  orgId: string;
  athleteId: string;
  customizesSessionId: string | null;
  sessionType: SessionType;
  scheduledAt: string;
  targetDistanceM: number | null;
  targetDurationS: number | null;
  targetPaceSPerKm: number | null;
}

export interface UpdateTrainingSessionFieldsInput {
  sessionType?: SessionType;
  scheduledAt?: string;
  targetDistanceM?: number | null;
  targetDurationS?: number | null;
  targetPaceSPerKm?: number | null;
}

export type UpdateManagerSessionInput = UpdateTrainingSessionFieldsInput;

export interface CreateFreeSessionInput {
  orgId: string;
  athleteId: string;
  sessionType: SessionType;
  scheduledAt: string;
  targetDistanceM: number | null;
  targetDurationS: number | null;
  targetPaceSPerKm: number | null;
}

export type UpdateFreeSessionInput = UpdateTrainingSessionFieldsInput;

export interface SessionLogData {
  id: string;
  sessionId: string;
  athleteId: string;
  completed: boolean;
  rpe: RpeValue | null;
  distanceM: number | null;
  durationS: number | null;
  performedAt: Date;
  extra: SessionLogExtra | null;
}

export interface SessionLogFieldsInput {
  completed: boolean;
  rpe: RpeValue | null;
  distanceM: number | null;
  durationS: number | null;
  performedAt?: string;
  extra: SessionLogExtra | null;
  grantHealthConsent?: boolean;
}

export interface CreateSessionLogInput extends SessionLogFieldsInput {
  orgId: string;
  sessionId: string;
  athleteId: string;
}

export interface UpdateSessionLogInput {
  completed?: boolean;
  rpe?: RpeValue | null;
  distanceM?: number | null;
  durationS?: number | null;
  performedAt?: string;
  extra?: SessionLogExtra | null;
  grantHealthConsent?: boolean;
}

export interface CreateFreeSessionWithLogInput {
  orgId: string;
  athleteId: string;
  session: {
    sessionType: SessionType;
    scheduledAt: string;
    targetDistanceM: number | null;
    targetDurationS: number | null;
    targetPaceSPerKm: number | null;
  };
  log: SessionLogFieldsInput;
}

export interface FreeSessionWithLogData {
  session: TrainingSessionData;
  log: SessionLogData;
}

export const DEFAULT_SESSION_LOG_LIST_LIMIT = 200;
export const MAX_SESSION_LOG_LIST_LIMIT = 200;

export interface SessionLogWriteResult {
  log: SessionLogData;
  volumeTrend: VolumeTrend | null;
  /**
   * True only when this save caused the club week to cross above the +10 % threshold
   * (used to avoid emitting duplicate VOLUME_ALERT notifications).
   * To check whether the week as a whole is above +10 %, use `volumeTrend?.volumeAlertTriggered`.
   */
  volumeAlertCrossed: boolean;
}

export interface FreeSessionWithLogWriteResult extends FreeSessionWithLogData {
  volumeTrend: VolumeTrend | null;
  /**
   * True only when this save caused the club week to cross above the +10 % threshold
   * (used to avoid emitting duplicate VOLUME_ALERT notifications).
   * To check whether the week as a whole is above +10 %, use `volumeTrend?.volumeAlertTriggered`.
   */
  volumeAlertCrossed: boolean;
}

export type VolumeTrendCalculator = (
  athleteId: string,
  date: Date,
  orgId: string,
  db?: Prisma.TransactionClient
) => Promise<VolumeTrend>;

export type SessionLogAuditRecorder = (
  tx: Prisma.TransactionClient,
  entries: readonly AuditEntry[]
) => Promise<void>;

export type TrainingRealtimePublisher = (
  tx: Prisma.TransactionClient,
  channel: string,
  payload: RealtimeEvent["payload"]
) => Promise<void>;

export interface SessionLogPreviousVolumeState {
  completed: boolean;
  distanceM: number | null;
  performedAt: Date;
}

export type SessionLogBeforeUpdateCallback = (
  next: {
    athleteId: string;
    completed: boolean;
    distanceM: number | null;
    performedAt: Date;
  },
  previous: SessionLogPreviousVolumeState,
  tx: Prisma.TransactionClient
) => Promise<void>;

export interface SessionLogWriteMeta {
  healthConsentGranted: boolean;
}

export type SessionLogMutationCallback = (
  log: SessionLogData,
  tx: Prisma.TransactionClient,
  meta?: SessionLogWriteMeta
) => Promise<void>;

export type SessionLogUpdateCallback = (
  log: SessionLogData,
  tx: Prisma.TransactionClient,
  previous: SessionLogPreviousVolumeState,
  meta?: SessionLogWriteMeta
) => Promise<void>;

export type FreeSessionLoggedUpdateCallback = (
  updated: { sessionLogId: string; sessionId: string },
  tx: Prisma.TransactionClient
) => Promise<void>;

export type SessionLogDeleteCallback = (
  deleted: { sessionLogId: string; sessionId: string },
  tx: Prisma.TransactionClient
) => Promise<void>;

export type SessionLogReadCallback = (
  logs: SessionLogData[],
  tx: Prisma.TransactionClient
) => Promise<void>;

export interface GetSessionLogForManagerInput {
  orgId: string;
  sessionId: string;
  athleteId?: string;
}

export interface GetSessionLogForAthleteInput {
  orgId: string;
  athleteId: string;
  sessionId: string;
}

export interface GetOwnSessionLogInput {
  orgId: string;
  athleteId: string;
  sessionId: string;
}

export interface ListSessionLogsForSessionInput {
  orgId: string;
  sessionId: string;
  limit?: number;
}

export interface ListAthleteSessionLogsInput {
  orgId: string;
  athleteId: string;
  limit?: number;
}

export interface ListOwnSessionLogsInput {
  athleteId: string;
  orgId?: string;
  limit?: number;
}

// The types live in the notification catalog (#326): imported for the types below and
// re-exported so importers keep working
import {
  CUSTOMIZED_SESSION_CREATED,
  CUSTOMIZED_SESSION_DELETED,
  CUSTOMIZED_SESSION_UPDATED,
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
} from "@/lib/notifications/catalog";
export {
  CUSTOMIZED_SESSION_CREATED,
  CUSTOMIZED_SESSION_DELETED,
  CUSTOMIZED_SESSION_UPDATED,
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
};

export type TrainingTemplateManagerNotificationType =
  | typeof TRAINING_TEMPLATE_CREATED
  | typeof TRAINING_TEMPLATE_UPDATED
  | typeof TRAINING_TEMPLATE_DELETED;

export type TrainingSessionGroupNotificationType =
  | typeof TRAINING_SESSION_UPDATED
  | typeof TRAINING_SESSION_DELETED;

export type CustomizedSessionNotificationType =
  | typeof CUSTOMIZED_SESSION_CREATED
  | typeof CUSTOMIZED_SESSION_UPDATED
  | typeof CUSTOMIZED_SESSION_DELETED;

export type SessionLogNotificationType =
  | typeof SESSION_LOG_CREATED
  | typeof SESSION_LOG_UPDATED
  | typeof SESSION_LOG_DELETED
  | typeof VOLUME_ALERT;

export type TrainingNotificationType =
  | TrainingTemplateManagerNotificationType
  | typeof TRAINING_TEMPLATE_ASSIGNED
  | TrainingSessionGroupNotificationType
  | CustomizedSessionNotificationType
  | SessionLogNotificationType;

export type TrainingNotifyInput =
  | {
      userId: string;
      type: TrainingTemplateManagerNotificationType;
      payload: {
        orgId: string;
        templateId: string;
      };
    }
  | {
      userId: string;
      type: typeof TRAINING_TEMPLATE_ASSIGNED;
      payload: {
        orgId: string;
        templateId: string;
        groupId: string;
      };
    }
  | {
      userId: string;
      type: TrainingSessionGroupNotificationType;
      payload: {
        orgId: string;
        sessionId: string;
        groupId: string;
      };
    }
  | {
      userId: string;
      type: CustomizedSessionNotificationType;
      payload: {
        orgId: string;
        sessionId: string;
        athleteId: string;
      };
    }
  | {
      userId: string;
      type: SessionLogNotificationType;
      payload: {
        orgId: string;
        sessionId: string;
        sessionLogId: string;
        athleteId: string;
      };
    };

export type TrainingNotify = (
  tx: Prisma.TransactionClient,
  input: TrainingNotifyInput
) => Promise<bigint | null>;

// Runs inside the repository's $transaction so notifications commit or roll back atomically with the template write.
export type TrainingMutationCallback = (
  templateId: string,
  tx: Prisma.TransactionClient
) => Promise<void>;

export type TrainingAssignCallback = (
  athleteIds: string[],
  tx: Prisma.TransactionClient
) => Promise<void>;

export type CustomizedSessionCreateCallback = (
  sessionId: string,
  tx: Prisma.TransactionClient
) => Promise<void>;

export type TrainingSessionMutationTarget =
  | {
      kind: "group";
      sessionId: string;
      groupId: string;
      athleteIds: string[];
    }
  | {
      kind: "group_orphan";
      sessionId: string;
    }
  | {
      kind: "customized";
      sessionId: string;
      athleteId: string;
    };

export type TrainingSessionMutationCallback = (
  target: TrainingSessionMutationTarget,
  tx: Prisma.TransactionClient
) => Promise<void>;

export interface TrainingRepository {
  findRole(
    orgId: string,
    userId: string,
    tx?: Prisma.TransactionClient
  ): Promise<MembershipRole | null>;
  findOtherManagerIds(
    orgId: string,
    excludeUserId: string,
    tx?: Prisma.TransactionClient
  ): Promise<string[]>;
  findManagerIds(
    orgId: string,
    tx?: Prisma.TransactionClient
  ): Promise<string[]>;
  findById(id: string): Promise<TrainingTemplateData | null>;
  listForManager(orgId: string): Promise<TrainingTemplateData[]>;
  listForAthlete(orgId: string, athleteId: string): Promise<TrainingTemplateData[]>;
  create(
    input: CreateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData>;
  update(
    orgId: string,
    id: string,
    input: UpdateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData>;
  delete(
    orgId: string,
    id: string,
    afterWrite?: TrainingMutationCallback
  ): Promise<void>;
  assignTemplateToGroup(
    input: AssignTrainingTemplateInput,
    afterAssign?: TrainingAssignCallback
  ): Promise<TrainingSessionData[]>;
  getAthleteSchedule(
    orgId: string,
    athleteId: string
  ): Promise<TrainingSessionData[]>;
  listClubSessions(orgId: string): Promise<TrainingSessionData[]>;
  createCustomizedSession(
    input: CreateCustomizedSessionInput,
    afterCreate?: CustomizedSessionCreateCallback
  ): Promise<TrainingSessionData>;
  updateManagerSession(
    orgId: string,
    sessionId: string,
    input: UpdateManagerSessionInput,
    afterWrite?: TrainingSessionMutationCallback
  ): Promise<TrainingSessionData>;
  deleteManagerSession(
    orgId: string,
    sessionId: string,
    afterDelete?: TrainingSessionMutationCallback
  ): Promise<void>;
  createFreeSession(
    input: CreateFreeSessionInput,
    tx?: Prisma.TransactionClient
  ): Promise<TrainingSessionData>;
  updateFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateFreeSessionInput,
    afterLoggedUpdate?: FreeSessionLoggedUpdateCallback
  ): Promise<TrainingSessionData>;
  deleteFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void>;
  createSessionLog(
    input: CreateSessionLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<SessionLogData>;
  updateSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateSessionLogInput,
    afterWrite?: SessionLogUpdateCallback,
    beforeWrite?: SessionLogBeforeUpdateCallback
  ): Promise<SessionLogData>;
  deleteSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void>;
  createFreeSessionWithLog(
    input: CreateFreeSessionWithLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<FreeSessionWithLogData>;
  getSessionLogForManager(
    input: GetSessionLogForManagerInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData | null>;
  getSessionLogForAthlete(
    input: GetSessionLogForAthleteInput
  ): Promise<SessionLogData | null>;
  getOwnSessionLog(
    input: GetOwnSessionLogInput
  ): Promise<SessionLogData | null>;
  listSessionLogsForSessionForManager(
    input: ListSessionLogsForSessionInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]>;
  listAthleteSessionLogsForManager(
    input: ListAthleteSessionLogsInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]>;
  listOwnSessionLogs(
    input: ListOwnSessionLogsInput
  ): Promise<SessionLogData[]>;
}
