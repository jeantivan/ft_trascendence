import { randomUUID } from "node:crypto";
import type {
  MembershipRole,
  Prisma,
  SessionOrigin,
} from "@/generated/prisma/client";
import { normalizeId } from "@/lib/org/schemas";
import {
  isDuplicateTemplateAssignment,
  type SessionSignature,
} from "@/lib/training/duplicate-assignment";
import { CURRENT_HEALTH_CONSENT_VERSION } from "@/lib/auth/user-repository";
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
} from "@/lib/training/errors";
import { excludeSubstitutedGroupSessions } from "@/lib/training/schedule";
import {
  getSessionLogInvariantError,
  hasSessionLogHealthData,
  normalizeSessionLogExtra,
  type SessionLogExtra,
} from "@/lib/training/schemas";
import {
  areSessionMetricsConsistent,
  computeScheduledAtUtc,
  INCONSISTENT_SESSION_METRICS_MESSAGE,
} from "@/lib/training/units";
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
  type TemplateSessionData,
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
} from "@/lib/training/types";

function normalizeSessionLogListLimit(limit?: number): number {
  if (limit === undefined) {
    return DEFAULT_SESSION_LOG_LIST_LIMIT;
  }
  if (!Number.isInteger(limit) || limit < 1) {
    return 1;
  }
  return Math.min(limit, MAX_SESSION_LOG_LIST_LIMIT);
}
import type { SeedSessionInput } from "./training-repository-contract";

interface StoredSession {
  id: string;
  orgId?: string;
  origin?: SessionOrigin;
  sourceTemplateId: string | null;
  customizesSessionId?: string | null;
  groupId?: string | null;
  athleteId?: string | null;
  sessionType?: TemplateSessionData["sessionType"];
  dayOffset?: number;
  targetDistanceM?: number | null;
  targetDurationS?: number | null;
  targetPaceSPerKm?: number | null;
  scheduledAt?: Date;
}

function toClubSessionData(
  session: StoredSession,
  normalizedOrgId: string
): TrainingSessionData | null {
  if (
    session.orgId !== normalizedOrgId ||
    !session.origin ||
    !session.sessionType ||
    !session.scheduledAt
  ) {
    return null;
  }
  return {
    id: session.id,
    orgId: session.orgId,
    origin: session.origin,
    sessionType: session.sessionType,
    targetDistanceM: session.targetDistanceM ?? null,
    targetDurationS: session.targetDurationS ?? null,
    targetPaceSPerKm: session.targetPaceSPerKm ?? null,
    scheduledAt: session.scheduledAt,
    groupId: session.groupId ?? null,
    athleteId: session.athleteId ?? null,
    sourceTemplateId: session.sourceTemplateId,
    customizesSessionId: session.customizesSessionId ?? null,
  };
}

function compareSessions(
  a: TrainingSessionData,
  b: TrainingSessionData
): number {
  return (
    a.scheduledAt.getTime() - b.scheduledAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

function compareSessionLogs(a: SessionLogData, b: SessionLogData): number {
  return (
    b.performedAt.getTime() - a.performedAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

function cloneSessionLog(log: SessionLogData): SessionLogData {
  return {
    ...log,
    extra: log.extra ? { ...log.extra } : null,
  };
}

export const IN_MEMORY_TX_TOKEN = Symbol(
  "in-memory-tx"
) as unknown as Prisma.TransactionClient;

export class InMemoryTrainingRepository implements TrainingRepository {
  private templates: Map<string, TrainingTemplateData> = new Map();
  private memberships: Map<string, MembershipRole> = new Map();
  private orgTimezones: Map<string, string> = new Map();
  private groups: Map<string, string> = new Map();
  private athleteGroups: Map<string, Set<string>> = new Map();
  private groupTemplates: Map<string, Set<string>> = new Map();
  private sessionLogs: Map<string, SessionLogData> = new Map();
  private healthConsents: Map<string, { at: Date; version: number }> = new Map();
  public healthConsentAudits: Array<{
    actorId: string;
    subjectId: string;
    actorRole: null;
    action: "consent_given";
    resource: "health_consent";
    resourceId: null;
  }> = [];
  private linkedEvents: Array<{ sessionId: string | null; cancelledAt: Date | null }> = [];
  public copiedSessions: StoredSession[] = [];

  setHealthConsent(
    userId: string,
    at: Date | null,
    version: number | null = at ? CURRENT_HEALTH_CONSENT_VERSION : null
  ): void {
    const normalizedUserId = normalizeId(userId);
    if (at === null || version === null) {
      this.healthConsents.delete(normalizedUserId);
      return;
    }
    this.healthConsents.set(normalizedUserId, { at, version });
  }

  getHealthConsent(userId: string): { at: Date; version: number } | null {
    return this.healthConsents.get(normalizeId(userId)) ?? null;
  }

  getSessionLog(sessionId: string, athleteId: string): SessionLogData | null {
    const log = this.sessionLogs.get(
      `${normalizeId(sessionId)}:${normalizeId(athleteId)}`
    );
    return log ? { ...log, extra: log.extra ? { ...log.extra } : null } : null;
  }

  addOrganization(orgId: string, timezone = "Europe/Madrid"): void {
    this.orgTimezones.set(normalizeId(orgId), timezone);
  }

  addGroup(orgId: string, groupId: string): void {
    this.groups.set(normalizeId(groupId), normalizeId(orgId));
  }

  addMember(orgId: string, userId: string, role: MembershipRole): void {
    this.memberships.set(`${normalizeId(orgId)}:${normalizeId(userId)}`, role);
  }

  removeMember(orgId: string, userId: string): void {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedUserId = normalizeId(userId);
    this.memberships.delete(`${normalizedOrgId}:${normalizedUserId}`);
    const groups = this.athleteGroups.get(normalizedUserId);
    if (groups) {
      for (const groupId of [...groups]) {
        if (this.groups.get(groupId) === normalizedOrgId) {
          groups.delete(groupId);
        }
      }
    }
  }

  addAthleteToGroup(athleteId: string, groupId: string): void {
    const normalizedAthleteId = normalizeId(athleteId);
    const groups = this.athleteGroups.get(normalizedAthleteId) ?? new Set();
    groups.add(normalizeId(groupId));
    this.athleteGroups.set(normalizedAthleteId, groups);
  }

  removeAthleteFromGroup(athleteId: string, groupId: string): void {
    const groups = this.athleteGroups.get(normalizeId(athleteId));
    groups?.delete(normalizeId(groupId));
  }

  deleteGroup(groupId: string): void {
    const normalizedGroupId = normalizeId(groupId);
    this.groups.delete(normalizedGroupId);
    this.groupTemplates.delete(normalizedGroupId);
    for (const groups of this.athleteGroups.values()) {
      groups.delete(normalizedGroupId);
    }
    for (const session of this.copiedSessions) {
      if (session.groupId === normalizedGroupId) {
        session.groupId = null;
      }
    }
  }

  seedSession(input: SeedSessionInput): TrainingSessionData {
    const record: TrainingSessionData = {
      id: randomUUID(),
      orgId: normalizeId(input.orgId),
      origin: input.origin,
      sessionType: input.sessionType,
      targetDistanceM: input.targetDistanceM ?? null,
      targetDurationS: input.targetDurationS ?? null,
      targetPaceSPerKm: input.targetPaceSPerKm ?? null,
      scheduledAt: input.scheduledAt,
      groupId: input.groupId ? normalizeId(input.groupId) : null,
      athleteId: input.athleteId ? normalizeId(input.athleteId) : null,
      sourceTemplateId: input.sourceTemplateId
        ? normalizeId(input.sourceTemplateId)
        : null,
      customizesSessionId: input.customizesSessionId
        ? normalizeId(input.customizesSessionId)
        : null,
    };
    this.copiedSessions.push(record);
    return { ...record };
  }

  seedSessionLog(sessionId: string, athleteId: string): void {
    const normalizedSessionId = normalizeId(sessionId);
    const normalizedAthleteId = normalizeId(athleteId);
    this.sessionLogs.set(`${normalizedSessionId}:${normalizedAthleteId}`, {
      id: randomUUID(),
      sessionId: normalizedSessionId,
      athleteId: normalizedAthleteId,
      completed: true,
      rpe: null,
      distanceM: null,
      durationS: null,
      performedAt: new Date("2026-07-11T10:00:00.000Z"),
      extra: null,
    });
  }

  seedLinkedEvent(sessionId: string, cancelledAt: Date | null = null): void {
    this.linkedEvents.push({
      sessionId: normalizeId(sessionId),
      cancelledAt,
    });
  }

  seedTemplateAssignment(groupId: string, templateId: string): void {
    const normalizedGroupId = normalizeId(groupId);
    const normalizedTemplateId = normalizeId(templateId);
    const templates = this.groupTemplates.get(normalizedGroupId) ?? new Set();
    templates.add(normalizedTemplateId);
    this.groupTemplates.set(normalizedGroupId, templates);
    const template = this.templates.get(normalizedTemplateId);
    if (template && template.sessions.length > 0) {
      for (const s of template.sessions) {
        this.copiedSessions.push({
          id: randomUUID(),
          sourceTemplateId: normalizedTemplateId,
          groupId: normalizedGroupId,
          sessionType: s.sessionType,
          dayOffset: s.dayOffset,
          targetDistanceM: s.targetDistanceM ?? null,
        });
      }
    } else {
      this.copiedSessions.push({
        id: randomUUID(),
        sourceTemplateId: normalizedTemplateId,
        groupId: normalizedGroupId,
      });
    }
  }

  async findRole(orgId: string, userId: string): Promise<MembershipRole | null> {
    return (
      this.memberships.get(`${normalizeId(orgId)}:${normalizeId(userId)}`) ??
      null
    );
  }

  private queryManagerIds(orgId: string, excludeUserId?: string): string[] {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedExcludeId =
      excludeUserId !== undefined ? normalizeId(excludeUserId) : undefined;
    const managers: string[] = [];
    for (const [key, role] of this.memberships.entries()) {
      if (role === "manager") {
        const [mOrgId, mUserId] = key.split(":");
        if (
          mOrgId === normalizedOrgId &&
          (normalizedExcludeId === undefined || mUserId !== normalizedExcludeId)
        ) {
          managers.push(mUserId);
        }
      }
    }
    return managers.sort();
  }

  async findOtherManagerIds(
    orgId: string,
    excludeUserId: string
  ): Promise<string[]> {
    return this.queryManagerIds(orgId, excludeUserId);
  }

  async findManagerIds(orgId: string): Promise<string[]> {
    return this.queryManagerIds(orgId);
  }

  async findById(id: string): Promise<TrainingTemplateData | null> {
    const template = this.templates.get(normalizeId(id));
    if (!template) return null;
    return {
      ...template,
      sessions: [...template.sessions].sort((a, b) => a.position - b.position),
    };
  }

  async listForManager(orgId: string): Promise<TrainingTemplateData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const list: TrainingTemplateData[] = [];
    for (const template of this.templates.values()) {
      if (template.orgId === normalizedOrgId) {
        list.push({
          ...template,
          sessions: [...template.sessions].sort((a, b) => a.position - b.position),
        });
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async listForAthlete(orgId: string, athleteId: string): Promise<TrainingTemplateData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const athleteGroups =
      this.athleteGroups.get(normalizeId(athleteId)) ?? new Set();
    const visibleTemplateIds = new Set<string>();
    for (const groupId of athleteGroups) {
      const templates = this.groupTemplates.get(groupId);
      if (templates) {
        for (const tId of templates) {
          visibleTemplateIds.add(tId);
        }
      }
    }

    const list: TrainingTemplateData[] = [];
    for (const template of this.templates.values()) {
      if (
        template.orgId === normalizedOrgId &&
        visibleTemplateIds.has(template.id)
      ) {
        list.push({
          ...template,
          sessions: [...template.sessions].sort((a, b) => a.position - b.position),
        });
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async create(
    input: CreateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData> {
    const id = randomUUID();
    const sessions: TemplateSessionData[] = input.sessions.map((s, index) => ({
      ...s,
      position: index,
    }));
    const record: TrainingTemplateData = {
      id,
      orgId: normalizeId(input.orgId),
      name: input.name,
      createdBy: normalizeId(input.createdBy),
      sessions,
    };
    this.templates.set(id, record);
    try {
      await afterWrite?.(id, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.templates.delete(id);
      throw error;
    }
    return { ...record };
  }

  async update(
    orgId: string,
    id: string,
    input: UpdateTrainingTemplateInput,
    afterWrite?: TrainingMutationCallback
  ): Promise<TrainingTemplateData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedId = normalizeId(id);
    const existing = this.templates.get(normalizedId);
    if (!existing || existing.orgId !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }
    const name = input.name ?? existing.name;
    const sessions: TemplateSessionData[] = input.sessions
      ? input.sessions.map((s, index) => ({ ...s, position: index }))
      : existing.sessions;

    const updated: TrainingTemplateData = {
      ...existing,
      name,
      sessions,
    };
    this.templates.set(normalizedId, updated);
    try {
      await afterWrite?.(normalizedId, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.templates.set(normalizedId, existing);
      throw error;
    }
    return { ...updated };
  }

  async delete(
    orgId: string,
    id: string,
    afterWrite?: TrainingMutationCallback
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedId = normalizeId(id);
    const existing = this.templates.get(normalizedId);
    if (!existing || existing.orgId !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }
    const affectedSessionIndices: number[] = [];
    this.templates.delete(normalizedId);
    this.copiedSessions.forEach((session, idx) => {
      if (session.sourceTemplateId === normalizedId) {
        affectedSessionIndices.push(idx);
        session.sourceTemplateId = null;
      }
    });
    try {
      await afterWrite?.(normalizedId, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.templates.set(normalizedId, existing);
      for (const idx of affectedSessionIndices) {
        this.copiedSessions[idx].sourceTemplateId = normalizedId;
      }
      throw error;
    }
  }

  async assignTemplateToGroup(
    input: AssignTrainingTemplateInput,
    afterAssign?: TrainingAssignCallback
  ): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedTemplateId = normalizeId(input.templateId);
    const normalizedGroupId = normalizeId(input.groupId);

    const template = this.templates.get(normalizedTemplateId);
    if (!template || template.orgId !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }
    if (this.groups.get(normalizedGroupId) !== normalizedOrgId) {
      throw new TrainingNotFoundError();
    }

    const timezone = this.orgTimezones.get(normalizedOrgId) ?? "Europe/Madrid";
    const sortedSessions = [...template.sessions].sort(
      (a, b) => a.position - b.position
    );
    const created: TrainingSessionData[] = sortedSessions.map((s) => ({
      id: randomUUID(),
      orgId: normalizedOrgId,
      origin: "template",
      sessionType: s.sessionType,
      targetDistanceM: s.targetDistanceM ?? null,
      targetDurationS: s.targetDurationS ?? null,
      targetPaceSPerKm: s.targetPaceSPerKm ?? null,
      scheduledAt: computeScheduledAtUtc(input.startDate, s.dayOffset, timezone),
      groupId: normalizedGroupId,
      athleteId: null,
      sourceTemplateId: normalizedTemplateId,
      customizesSessionId: null,
    }));

    if (created.length > 0) {
      const existingSessions: SessionSignature[] = [];
      for (const session of this.copiedSessions) {
        if (
          session.orgId === normalizedOrgId &&
          session.groupId === normalizedGroupId &&
          session.sourceTemplateId === normalizedTemplateId &&
          session.origin === "template" &&
          session.scheduledAt &&
          session.sessionType
        ) {
          existingSessions.push({
            scheduledAt: session.scheduledAt,
            sessionType: session.sessionType,
          });
        }
      }
      if (isDuplicateTemplateAssignment(created, existingSessions)) {
        throw new TrainingConflictError();
      }
    }

    const athleteIds: string[] = [];
    for (const [athleteId, groups] of this.athleteGroups.entries()) {
      if (
        groups.has(normalizedGroupId) &&
        this.memberships.get(`${normalizedOrgId}:${athleteId}`) === "athlete"
      ) {
        athleteIds.push(athleteId);
      }
    }

    const prevLength = this.copiedSessions.length;
    const prevTemplates = new Set(
      this.groupTemplates.get(normalizedGroupId) ?? []
    );
    this.copiedSessions.push(...created);
    const templates = new Set(prevTemplates);
    templates.add(normalizedTemplateId);
    this.groupTemplates.set(normalizedGroupId, templates);

    try {
      await afterAssign?.(athleteIds, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.copiedSessions.length = prevLength;
      this.groupTemplates.set(normalizedGroupId, prevTemplates);
      throw error;
    }

    return created.map((s) => ({ ...s }));
  }

  async getAthleteSchedule(
    orgId: string,
    athleteId: string
  ): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const memberGroups =
      this.athleteGroups.get(normalizedAthleteId) ?? new Set<string>();

    const results: TrainingSessionData[] = [];
    for (const stored of this.copiedSessions) {
      const session = toClubSessionData(stored, normalizedOrgId);
      if (!session) {
        continue;
      }

      const isGroupTemplate =
        session.origin === "template" &&
        session.groupId !== null &&
        memberGroups.has(session.groupId) &&
        this.groups.get(session.groupId) === normalizedOrgId;

      const isLoggedTemplate =
        session.origin === "template" &&
        session.athleteId === null &&
        this.sessionLogs.has(`${session.id}:${normalizedAthleteId}`);

      const isPersonalSession =
        (session.origin === "customized" || session.origin === "free") &&
        session.athleteId === normalizedAthleteId;

      if (isGroupTemplate || isLoggedTemplate || isPersonalSession) {
        results.push(session);
      }
    }

    const sorted = results.sort(compareSessions);

    const loggedSessionIds = new Set<string>();
    for (const session of sorted) {
      if (this.sessionLogs.has(`${session.id}:${normalizedAthleteId}`)) {
        loggedSessionIds.add(session.id);
      }
    }

    return excludeSubstitutedGroupSessions(sorted, loggedSessionIds);
  }

  async listClubSessions(orgId: string): Promise<TrainingSessionData[]> {
    const normalizedOrgId = normalizeId(orgId);
    const results: TrainingSessionData[] = [];

    for (const stored of this.copiedSessions) {
      const session = toClubSessionData(stored, normalizedOrgId);
      if (!session) {
        continue;
      }

      const isClubTemplate =
        session.origin === "template" && session.athleteId === null;
      const isActiveAthleteSession =
        (session.origin === "customized" || session.origin === "free") &&
        session.athleteId !== null &&
        this.memberships.get(`${normalizedOrgId}:${session.athleteId}`) ===
          "athlete";

      if (isClubTemplate || isActiveAthleteSession) {
        results.push(session);
      }
    }

    return results.sort(compareSessions);
  }

  private isActiveClubAthlete(orgId: string, userId: string): boolean {
    return (
      this.memberships.get(`${normalizeId(orgId)}:${normalizeId(userId)}`) ===
      "athlete"
    );
  }

  private hasAnySessionLog(sessionId: string): boolean {
    const prefix = `${normalizeId(sessionId)}:`;
    for (const key of this.sessionLogs.keys()) {
      if (key.startsWith(prefix)) {
        return true;
      }
    }
    return false;
  }

  private findGroupAthletesToNotify(
    orgId: string,
    groupId: string,
    sessionId: string
  ): string[] {
    const normalizedOrgId = normalizeId(orgId);
    const substitutedAthleteIds = new Set<string>();
    for (const stored of this.copiedSessions) {
      if (
        stored.orgId === normalizedOrgId &&
        stored.origin === "customized" &&
        stored.customizesSessionId === sessionId &&
        stored.athleteId
      ) {
        substitutedAthleteIds.add(normalizeId(stored.athleteId));
      }
    }

    const athleteIds: string[] = [];
    for (const [athleteId, groups] of this.athleteGroups.entries()) {
      if (
        groups.has(groupId) &&
        this.isActiveClubAthlete(normalizedOrgId, athleteId) &&
        !substitutedAthleteIds.has(athleteId)
      ) {
        athleteIds.push(athleteId);
      }
    }
    return athleteIds;
  }

  private resolveManagerWritableSession(
    orgId: string,
    sessionId: string
  ): {
    index: number;
    session: TrainingSessionData;
    target: TrainingSessionMutationTarget;
  } {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);

    let index = -1;
    let session: TrainingSessionData | null = null;
    for (let i = 0; i < this.copiedSessions.length; i++) {
      const stored = this.copiedSessions[i];
      if (stored.id === normalizedSessionId) {
        session = toClubSessionData(stored, normalizedOrgId);
        index = i;
        break;
      }
    }

    if (!session || index === -1) {
      throw new TrainingNotFoundError();
    }

    if (session.origin === "free") {
      if (
        session.athleteId !== null &&
        this.isActiveClubAthlete(normalizedOrgId, session.athleteId)
      ) {
        throw new TrainingForbiddenError(
          "Un Manager no puede modificar ni eliminar una Free Session"
        );
      }
      throw new TrainingNotFoundError();
    }

    if (session.origin === "customized") {
      if (
        session.athleteId === null ||
        !this.isActiveClubAthlete(normalizedOrgId, session.athleteId)
      ) {
        throw new TrainingNotFoundError();
      }
    } else if (session.athleteId !== null) {
      throw new TrainingNotFoundError();
    }

    if (this.hasAnySessionLog(session.id)) {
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
      target = {
        kind: "group",
        sessionId: session.id,
        groupId: session.groupId,
        athleteIds: this.findGroupAthletesToNotify(
          normalizedOrgId,
          session.groupId,
          session.id
        ),
      };
    } else {
      target = {
        kind: "group_orphan",
        sessionId: session.id,
      };
    }

    return { index, session, target };
  }

  async createCustomizedSession(
    input: CreateCustomizedSessionInput,
    afterCreate?: CustomizedSessionCreateCallback
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const normalizedCustomizesSessionId =
      input.customizesSessionId !== null
        ? normalizeId(input.customizesSessionId)
        : null;

    if (!this.isActiveClubAthlete(normalizedOrgId, normalizedAthleteId)) {
      throw new TrainingNotFoundError();
    }

    if (normalizedCustomizesSessionId !== null) {
      let parentSession: TrainingSessionData | null = null;
      for (const stored of this.copiedSessions) {
        if (stored.id === normalizedCustomizesSessionId) {
          parentSession = toClubSessionData(stored, normalizedOrgId);
          break;
        }
      }
      if (!parentSession) {
        throw new TrainingNotFoundError();
      }

      if (parentSession.origin !== "template" || parentSession.athleteId !== null) {
        if (
          parentSession.athleteId !== null &&
          !this.isActiveClubAthlete(normalizedOrgId, parentSession.athleteId)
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

      const memberGroups =
        this.athleteGroups.get(normalizedAthleteId) ?? new Set<string>();
      if (!memberGroups.has(parentSession.groupId)) {
        throw new TrainingValidationError(
          "El Athlete no pertenece al Group de la Session a adaptar"
        );
      }

      if (this.sessionLogs.has(`${parentSession.id}:${normalizedAthleteId}`)) {
        throw new TrainingConflictError(
          "No se puede adaptar una Session de grupo que este Athlete ya ha registrado",
          SESSION_ALREADY_LOGGED
        );
      }

      const alreadyCustomized = this.copiedSessions.some(
        (stored) =>
          stored.orgId === normalizedOrgId &&
          stored.origin === "customized" &&
          stored.athleteId === normalizedAthleteId &&
          stored.customizesSessionId === parentSession.id
      );
      if (alreadyCustomized) {
        throw new TrainingConflictError(
          "Ya existe una Customized Session para este Athlete sobre esta Session de grupo",
          CUSTOMIZED_SESSION_ALREADY_EXISTS
        );
      }
    }

    const timezone = this.orgTimezones.get(normalizedOrgId) ?? "Europe/Madrid";
    const record: TrainingSessionData = {
      id: randomUUID(),
      orgId: normalizedOrgId,
      origin: "customized",
      sessionType: input.sessionType,
      targetDistanceM: input.targetDistanceM,
      targetDurationS: input.targetDurationS,
      targetPaceSPerKm: input.targetPaceSPerKm,
      scheduledAt: computeScheduledAtUtc(input.scheduledAt, 0, timezone),
      groupId: null,
      athleteId: normalizedAthleteId,
      sourceTemplateId: null,
      customizesSessionId: normalizedCustomizesSessionId,
    };

    this.copiedSessions.push(record);
    try {
      await afterCreate?.(record.id, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.copiedSessions.pop();
      throw error;
    }

    return { ...record };
  }

  private assertMergedMetricsConsistent(
    session: TrainingSessionData,
    input: UpdateManagerSessionInput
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

  private applySessionUpdate(
    orgId: string,
    session: TrainingSessionData,
    input: UpdateManagerSessionInput
  ): TrainingSessionData {
    const timezone = this.orgTimezones.get(orgId) ?? "Europe/Madrid";
    return {
      ...session,
      sessionType:
        input.sessionType !== undefined ? input.sessionType : session.sessionType,
      scheduledAt:
        input.scheduledAt !== undefined
          ? computeScheduledAtUtc(input.scheduledAt, 0, timezone)
          : session.scheduledAt,
      targetDistanceM:
        input.targetDistanceM !== undefined
          ? input.targetDistanceM
          : session.targetDistanceM,
      targetDurationS:
        input.targetDurationS !== undefined
          ? input.targetDurationS
          : session.targetDurationS,
      targetPaceSPerKm:
        input.targetPaceSPerKm !== undefined
          ? input.targetPaceSPerKm
          : session.targetPaceSPerKm,
    };
  }

  async updateManagerSession(
    orgId: string,
    sessionId: string,
    input: UpdateManagerSessionInput,
    afterWrite?: TrainingSessionMutationCallback
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const { index, session, target } = this.resolveManagerWritableSession(
      normalizedOrgId,
      sessionId
    );

    this.assertMergedMetricsConsistent(session, input);

    const previous = this.copiedSessions[index];
    const updated = this.applySessionUpdate(normalizedOrgId, session, input);

    this.copiedSessions[index] = updated;
    try {
      await afterWrite?.(target, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.copiedSessions[index] = previous;
      throw error;
    }

    return { ...updated };
  }

  async deleteManagerSession(
    orgId: string,
    sessionId: string,
    afterDelete?: TrainingSessionMutationCallback
  ): Promise<void> {
    const { index, session, target } = this.resolveManagerWritableSession(
      orgId,
      sessionId
    );
    const hasActiveLinkedEvent = this.linkedEvents.some(
      (event) => event.sessionId === session.id && event.cancelledAt === null
    );
    if (hasActiveLinkedEvent) {
      throw new TrainingConflictError(
        "No se puede eliminar una sesión enlazada a un Event sin cancelar",
        SESSION_LINKED_TO_EVENT
      );
    }

    const [removed] = this.copiedSessions.splice(index, 1);
    const affectedChildren: StoredSession[] = [];
    for (const child of this.copiedSessions) {
      if (child.customizesSessionId === session.id) {
        affectedChildren.push(child);
        child.customizesSessionId = null;
      }
    }
    const affectedEvents: Array<{ sessionId: string | null; cancelledAt: Date | null }> = [];
    for (const event of this.linkedEvents) {
      if (event.sessionId === session.id) {
        affectedEvents.push(event);
        event.sessionId = null;
      }
    }

    try {
      await afterDelete?.(target, IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.copiedSessions.splice(index, 0, removed);
      for (const child of affectedChildren) {
        child.customizesSessionId = session.id;
      }
      for (const event of affectedEvents) {
        event.sessionId = session.id;
      }
      throw error;
    }
  }

  private resolveAthleteWritableFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string
  ): { index: number; session: TrainingSessionData } {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    let index = -1;
    let session: TrainingSessionData | null = null;
    for (let i = 0; i < this.copiedSessions.length; i++) {
      const stored = this.copiedSessions[i];
      if (stored.id === normalizedSessionId) {
        session = toClubSessionData(stored, normalizedOrgId);
        index = i;
        break;
      }
    }

    if (!session || index === -1) {
      throw new TrainingNotFoundError();
    }

    if (session.origin === "free") {
      if (session.athleteId === normalizedAthleteId) {
        return { index, session };
      }
      throw new TrainingNotFoundError();
    }

    if (session.origin === "customized") {
      if (session.athleteId === normalizedAthleteId) {
        throw new TrainingForbiddenError(
          "Solo puedes modificar o eliminar tus propias Free Sessions"
        );
      }
      throw new TrainingNotFoundError();
    }

    const memberGroups =
      this.athleteGroups.get(normalizedAthleteId) ?? new Set<string>();
    const isVisibleGroupTemplate =
      session.groupId !== null &&
      memberGroups.has(session.groupId) &&
      this.groups.get(session.groupId) === normalizedOrgId;
    const isLoggedTemplate =
      session.athleteId === null &&
      this.sessionLogs.has(`${session.id}:${normalizedAthleteId}`);

    if (isVisibleGroupTemplate || isLoggedTemplate) {
      throw new TrainingForbiddenError(
        "Solo puedes modificar o eliminar tus propias Free Sessions"
      );
    }
    throw new TrainingNotFoundError();
  }

  async createFreeSession(
    input: CreateFreeSessionInput,
    _tx?: Prisma.TransactionClient
  ): Promise<TrainingSessionData> {
    void _tx;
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

    const timezone = this.orgTimezones.get(normalizedOrgId) ?? "Europe/Madrid";
    const record: TrainingSessionData = {
      id: randomUUID(),
      orgId: normalizedOrgId,
      origin: "free",
      sessionType: input.sessionType,
      targetDistanceM: input.targetDistanceM,
      targetDurationS: input.targetDurationS,
      targetPaceSPerKm: input.targetPaceSPerKm,
      scheduledAt: computeScheduledAtUtc(input.scheduledAt, 0, timezone),
      groupId: null,
      athleteId: normalizedAthleteId,
      sourceTemplateId: null,
      customizesSessionId: null,
    };

    this.copiedSessions.push(record);
    return { ...record };
  }

  async updateFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateFreeSessionInput,
    afterLoggedUpdate?: FreeSessionLoggedUpdateCallback
  ): Promise<TrainingSessionData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const { index, session } = this.resolveAthleteWritableFreeSession(
      normalizedOrgId,
      normalizedAthleteId,
      sessionId
    );

    this.assertMergedMetricsConsistent(session, input);

    const previous = this.copiedSessions[index];
    const updated = this.applySessionUpdate(normalizedOrgId, session, input);
    this.copiedSessions[index] = updated;

    if (updated.sessionType !== session.sessionType && afterLoggedUpdate) {
      const existingLog = this.sessionLogs.get(
        `${session.id}:${normalizedAthleteId}`
      );
      if (existingLog) {
        try {
          await afterLoggedUpdate(
            { sessionLogId: existingLog.id, sessionId: session.id },
            IN_MEMORY_TX_TOKEN
          );
        } catch (error) {
          this.copiedSessions[index] = previous;
          throw error;
        }
      }
    }

    return { ...updated };
  }

  async deleteFreeSession(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void> {
    const normalizedAthleteId = normalizeId(athleteId);
    const { index, session } = this.resolveAthleteWritableFreeSession(
      orgId,
      normalizedAthleteId,
      sessionId
    );

    const [removedSession] = this.copiedSessions.splice(index, 1);
    // Mirror Prisma SessionLog.session ON DELETE CASCADE
    const logPrefix = `${session.id}:`;
    const removedLogs: Array<[string, SessionLogData]> = [];
    for (const [key, value] of Array.from(this.sessionLogs.entries())) {
      if (key.startsWith(logPrefix)) {
        removedLogs.push([key, value]);
        this.sessionLogs.delete(key);
      }
    }

    const ownLog = removedLogs.find(
      ([, log]) => log.athleteId === normalizedAthleteId
    )?.[1];
    if (ownLog) {
      try {
        await afterDelete?.(
          { sessionLogId: ownLog.id, sessionId: session.id },
          IN_MEMORY_TX_TOKEN
        );
      } catch (error) {
        this.copiedSessions.splice(index, 0, removedSession);
        for (const [key, value] of removedLogs) {
          this.sessionLogs.set(key, value);
        }
        throw error;
      }
    }
  }

  private assertSessionLogInvariants(state: {
    completed: boolean;
    rpe: number | null;
    extra: SessionLogExtra | null;
  }): void {
    const violation = getSessionLogInvariantError(state);
    if (violation) {
      throw new TrainingValidationError(violation.message);
    }
  }

  private assertExistingLogSessionAccess(
    session: TrainingSessionData,
    normalizedAthleteId: string
  ): void {
    if (session.origin === "template") {
      if (session.athleteId !== null) {
        throw new TrainingNotFoundError();
      }
      return;
    }
    if (session.athleteId !== normalizedAthleteId) {
      throw new TrainingNotFoundError();
    }
  }

  private resolvePerformedAtInMemory(
    orgId: string,
    performedAt: string | undefined,
    fallback: () => Date
  ): Date {
    if (performedAt === undefined) {
      return fallback();
    }
    const trimmed = performedAt.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const timezone = this.orgTimezones.get(orgId) ?? "Europe/Madrid";
      return computeScheduledAtUtc(trimmed, 0, timezone);
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 1970) {
      throw new TrainingValidationError("Fecha de realización inválida");
    }
    return parsed;
  }

  private applyHealthConsentCheck(
    athleteId: string,
    options: { requiresHealthData: boolean; grantHealthConsent: boolean }
  ): { healthConsentGranted: boolean; rollback: () => void } {
    if (!options.requiresHealthData && !options.grantHealthConsent) {
      return { healthConsentGranted: false, rollback: () => {} };
    }
    const normalizedAthleteId = normalizeId(athleteId);
    const previousConsent = this.healthConsents.get(normalizedAthleteId);

    if (options.grantHealthConsent) {
      const alreadyCurrent =
        previousConsent !== undefined &&
        previousConsent.version === CURRENT_HEALTH_CONSENT_VERSION;
      if (!alreadyCurrent) {
        this.healthConsents.set(normalizedAthleteId, {
          at: new Date(),
          version: CURRENT_HEALTH_CONSENT_VERSION,
        });
        this.healthConsentAudits.push({
          actorId: normalizedAthleteId,
          subjectId: normalizedAthleteId,
          actorRole: null,
          action: "consent_given",
          resource: "health_consent",
          resourceId: null,
        });
        return {
          healthConsentGranted: true,
          rollback: () => {
            if (previousConsent) {
              this.healthConsents.set(normalizedAthleteId, previousConsent);
            } else {
              this.healthConsents.delete(normalizedAthleteId);
            }
            this.healthConsentAudits.pop();
          },
        };
      }
      return { healthConsentGranted: false, rollback: () => {} };
    }

    if (options.requiresHealthData && !previousConsent) {
      throw new HealthConsentRequiredError();
    }
    return { healthConsentGranted: false, rollback: () => {} };
  }

  private findClubSession(
    orgId: string,
    sessionId: string
  ): TrainingSessionData {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedSessionId = normalizeId(sessionId);
    for (const stored of this.copiedSessions) {
      if (stored.id === normalizedSessionId) {
        const session = toClubSessionData(stored, normalizedOrgId);
        if (session) {
          return session;
        }
        break;
      }
    }
    throw new TrainingNotFoundError();
  }

  async createSessionLog(
    input: CreateSessionLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<SessionLogData> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedSessionId = normalizeId(input.sessionId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const extra = normalizeSessionLogExtra(input.extra);

    this.assertSessionLogInvariants({
      completed: input.completed,
      rpe: input.rpe,
      extra,
    });

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    if (session.origin === "free" || session.origin === "customized") {
      if (session.athleteId !== normalizedAthleteId) {
        throw new TrainingNotFoundError();
      }
    } else {
      if (session.athleteId !== null || session.groupId === null) {
        throw new TrainingNotFoundError();
      }
      const memberGroups =
        this.athleteGroups.get(normalizedAthleteId) ?? new Set<string>();
      if (
        !memberGroups.has(session.groupId) ||
        this.groups.get(session.groupId) !== normalizedOrgId
      ) {
        throw new TrainingNotFoundError();
      }
      const substituted = this.copiedSessions.some(
        (stored) =>
          stored.orgId === normalizedOrgId &&
          stored.origin === "customized" &&
          stored.athleteId === normalizedAthleteId &&
          stored.customizesSessionId === session.id
      );
      if (substituted) {
        throw new TrainingConflictError(
          "Esta sesión ha sido sustituida por una sesión personalizada",
          SESSION_SUBSTITUTED
        );
      }
    }

    const logKey = `${session.id}:${normalizedAthleteId}`;
    if (this.sessionLogs.has(logKey)) {
      throw new TrainingConflictError(
        "Ya existe un registro para esta sesión",
        SESSION_LOG_ALREADY_EXISTS
      );
    }

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.rpe,
      extra,
    });
    const { healthConsentGranted, rollback: rollbackConsent } =
      this.applyHealthConsentCheck(normalizedAthleteId, {
        requiresHealthData,
        grantHealthConsent: input.grantHealthConsent === true,
      });

    const record: SessionLogData = {
      id: randomUUID(),
      sessionId: session.id,
      athleteId: normalizedAthleteId,
      completed: input.completed,
      rpe: input.rpe,
      distanceM: input.distanceM,
      durationS: input.durationS,
      performedAt: this.resolvePerformedAtInMemory(
        normalizedOrgId,
        input.performedAt,
        () => new Date()
      ),
      extra: extra ? { ...extra } : null,
    };

    this.sessionLogs.set(logKey, record);
    try {
      await afterWrite?.(
        { ...record, extra: record.extra ? { ...record.extra } : null },
        IN_MEMORY_TX_TOKEN,
        { healthConsentGranted }
      );
    } catch (error) {
      this.sessionLogs.delete(logKey);
      rollbackConsent();
      throw error;
    }

    return { ...record, extra: record.extra ? { ...record.extra } : null };
  }

  async updateSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    input: UpdateSessionLogInput,
    afterWrite?: SessionLogUpdateCallback,
    beforeWrite?: SessionLogBeforeUpdateCallback
  ): Promise<SessionLogData> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    this.assertExistingLogSessionAccess(session, normalizedAthleteId);

    const logKey = `${session.id}:${normalizedAthleteId}`;
    const existing = this.sessionLogs.get(logKey);
    if (!existing) {
      throw new TrainingNotFoundError();
    }

    const normalizedExtra =
      input.extra !== undefined
        ? normalizeSessionLogExtra(input.extra)
        : undefined;

    const nextCompleted =
      input.completed !== undefined ? input.completed : existing.completed;
    const nextRpe = input.rpe !== undefined ? input.rpe : existing.rpe;
    const nextDistanceM =
      input.distanceM !== undefined ? input.distanceM : existing.distanceM;
    const nextPerformedAt =
      input.performedAt !== undefined
        ? this.resolvePerformedAtInMemory(
            normalizedOrgId,
            input.performedAt,
            () => existing.performedAt
          )
        : existing.performedAt;
    const nextExtra =
      normalizedExtra !== undefined ? normalizedExtra : existing.extra;

    this.assertSessionLogInvariants({
      completed: nextCompleted,
      rpe: nextRpe,
      extra: nextExtra,
    });

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.rpe,
      extra: normalizedExtra,
    });
    const { healthConsentGranted, rollback: rollbackConsent } =
      this.applyHealthConsentCheck(normalizedAthleteId, {
        requiresHealthData,
        grantHealthConsent: input.grantHealthConsent === true,
      });

    const previous: SessionLogPreviousVolumeState = {
      completed: existing.completed,
      distanceM: existing.distanceM,
      performedAt: existing.performedAt,
    };

    const updated: SessionLogData = {
      ...existing,
      completed: nextCompleted,
      rpe: nextRpe,
      distanceM: nextDistanceM,
      durationS:
        input.durationS !== undefined ? input.durationS : existing.durationS,
      performedAt: nextPerformedAt,
      extra: nextExtra ? { ...nextExtra } : null,
    };

    try {
      await beforeWrite?.(
        {
          athleteId: normalizedAthleteId,
          completed: nextCompleted,
          distanceM: nextDistanceM,
          performedAt: nextPerformedAt,
        },
        previous,
        IN_MEMORY_TX_TOKEN
      );
      this.sessionLogs.set(logKey, updated);
      await afterWrite?.(
        { ...updated, extra: updated.extra ? { ...updated.extra } : null },
        IN_MEMORY_TX_TOKEN,
        previous,
        { healthConsentGranted }
      );
    } catch (error) {
      this.sessionLogs.set(logKey, existing);
      rollbackConsent();
      throw error;
    }

    return { ...updated, extra: updated.extra ? { ...updated.extra } : null };
  }

  async deleteSessionLog(
    orgId: string,
    athleteId: string,
    sessionId: string,
    afterDelete?: SessionLogDeleteCallback
  ): Promise<void> {
    const normalizedOrgId = normalizeId(orgId);
    const normalizedAthleteId = normalizeId(athleteId);
    const normalizedSessionId = normalizeId(sessionId);

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    this.assertExistingLogSessionAccess(session, normalizedAthleteId);

    const logKey = `${session.id}:${normalizedAthleteId}`;
    const existing = this.sessionLogs.get(logKey);
    if (!existing) {
      throw new TrainingNotFoundError();
    }

    this.sessionLogs.delete(logKey);
    try {
      await afterDelete?.(
        { sessionLogId: existing.id, sessionId: session.id },
        IN_MEMORY_TX_TOKEN
      );
    } catch (error) {
      this.sessionLogs.set(logKey, existing);
      throw error;
    }
  }

  async createFreeSessionWithLog(
    input: CreateFreeSessionWithLogInput,
    afterWrite?: SessionLogMutationCallback
  ): Promise<FreeSessionWithLogData> {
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

    this.assertSessionLogInvariants({
      completed: input.log.completed,
      rpe: input.log.rpe,
      extra,
    });

    const requiresHealthData = hasSessionLogHealthData({
      rpe: input.log.rpe,
      extra,
    });
    const { healthConsentGranted, rollback: rollbackConsent } =
      this.applyHealthConsentCheck(normalizedAthleteId, {
        requiresHealthData,
        grantHealthConsent: input.log.grantHealthConsent === true,
      });

    const timezone = this.orgTimezones.get(normalizedOrgId) ?? "Europe/Madrid";
    const session: TrainingSessionData = {
      id: randomUUID(),
      orgId: normalizedOrgId,
      origin: "free",
      sessionType: input.session.sessionType,
      targetDistanceM: input.session.targetDistanceM,
      targetDurationS: input.session.targetDurationS,
      targetPaceSPerKm: input.session.targetPaceSPerKm,
      scheduledAt: computeScheduledAtUtc(input.session.scheduledAt, 0, timezone),
      groupId: null,
      athleteId: normalizedAthleteId,
      sourceTemplateId: null,
      customizesSessionId: null,
    };

    const log: SessionLogData = {
      id: randomUUID(),
      sessionId: session.id,
      athleteId: normalizedAthleteId,
      completed: input.log.completed,
      rpe: input.log.rpe,
      distanceM: input.log.distanceM,
      durationS: input.log.durationS,
      performedAt: this.resolvePerformedAtInMemory(
        normalizedOrgId,
        input.log.performedAt,
        () => session.scheduledAt
      ),
      extra: extra ? { ...extra } : null,
    };

    const logKey = `${session.id}:${normalizedAthleteId}`;
    this.copiedSessions.push(session);
    this.sessionLogs.set(logKey, log);
    try {
      await afterWrite?.(
        { ...log, extra: log.extra ? { ...log.extra } : null },
        IN_MEMORY_TX_TOKEN,
        { healthConsentGranted }
      );
    } catch (error) {
      this.copiedSessions.pop();
      this.sessionLogs.delete(logKey);
      rollbackConsent();
      throw error;
    }

    return {
      session: { ...session },
      log: cloneSessionLog(log),
    };
  }

  async getSessionLogForManager(
    input: GetSessionLogForManagerInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData | null> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedSessionId = normalizeId(input.sessionId);
    const normalizedAthleteId =
      input.athleteId !== undefined ? normalizeId(input.athleteId) : undefined;

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    let targetAthleteId: string;
    if (session.origin === "free" || session.origin === "customized") {
      if (session.athleteId === null) {
        throw new TrainingNotFoundError();
      }
      if (
        normalizedAthleteId !== undefined &&
        normalizedAthleteId !== session.athleteId
      ) {
        throw new TrainingNotFoundError();
      }
      targetAthleteId = session.athleteId;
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

    if (!this.isActiveClubAthlete(normalizedOrgId, targetAthleteId)) {
      throw new TrainingNotFoundError();
    }

    const stored = this.sessionLogs.get(`${session.id}:${targetAthleteId}`);
    const log = stored ? cloneSessionLog(stored) : null;
    await afterRead(log ? [cloneSessionLog(log)] : [], IN_MEMORY_TX_TOKEN);
    return log;
  }

  async getSessionLogForAthlete(
    input: GetSessionLogForAthleteInput
  ): Promise<SessionLogData | null> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const normalizedSessionId = normalizeId(input.sessionId);

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    if (session.origin === "free" || session.origin === "customized") {
      if (session.athleteId !== normalizedAthleteId) {
        throw new TrainingNotFoundError();
      }
      const stored = this.sessionLogs.get(`${session.id}:${normalizedAthleteId}`);
      return stored ? cloneSessionLog(stored) : null;
    }

    if (session.athleteId !== null) {
      throw new TrainingNotFoundError();
    }

    const existing = this.sessionLogs.get(`${session.id}:${normalizedAthleteId}`);
    if (existing) {
      return cloneSessionLog(existing);
    }

    const memberGroups =
      this.athleteGroups.get(normalizedAthleteId) ?? new Set<string>();
    if (
      session.groupId === null ||
      !memberGroups.has(session.groupId) ||
      this.groups.get(session.groupId) !== normalizedOrgId
    ) {
      throw new TrainingNotFoundError();
    }
    return null;
  }

  async getOwnSessionLog(
    input: GetOwnSessionLogInput
  ): Promise<SessionLogData | null> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const normalizedSessionId = normalizeId(input.sessionId);

    const hasSessionInOrg = this.copiedSessions.some(
      (stored) =>
        stored.id === normalizedSessionId && stored.orgId === normalizedOrgId
    );
    if (!hasSessionInOrg) {
      return null;
    }
    const stored = this.sessionLogs.get(
      `${normalizedSessionId}:${normalizedAthleteId}`
    );
    return stored ? cloneSessionLog(stored) : null;
  }

  async listSessionLogsForSessionForManager(
    input: ListSessionLogsForSessionInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedSessionId = normalizeId(input.sessionId);
    const take = normalizeSessionLogListLimit(input.limit);

    const session = this.findClubSession(normalizedOrgId, normalizedSessionId);

    if (session.origin === "free" || session.origin === "customized") {
      if (
        session.athleteId === null ||
        !this.isActiveClubAthlete(normalizedOrgId, session.athleteId)
      ) {
        throw new TrainingNotFoundError();
      }
    } else if (session.athleteId !== null) {
      throw new TrainingNotFoundError();
    }

    const logs: SessionLogData[] = [];
    for (const log of this.sessionLogs.values()) {
      if (
        log.sessionId === session.id &&
        this.isActiveClubAthlete(normalizedOrgId, log.athleteId)
      ) {
        logs.push(cloneSessionLog(log));
      }
    }
    logs.sort(compareSessionLogs);
    const bounded = logs.slice(0, take);
    await afterRead(bounded.map(cloneSessionLog), IN_MEMORY_TX_TOKEN);
    return bounded;
  }

  async listAthleteSessionLogsForManager(
    input: ListAthleteSessionLogsInput,
    afterRead: SessionLogReadCallback
  ): Promise<SessionLogData[]> {
    const normalizedOrgId = normalizeId(input.orgId);
    const normalizedAthleteId = normalizeId(input.athleteId);
    const take = normalizeSessionLogListLimit(input.limit);

    if (!this.isActiveClubAthlete(normalizedOrgId, normalizedAthleteId)) {
      throw new TrainingNotFoundError();
    }

    const orgSessionIds = new Set(
      this.copiedSessions
        .filter((s) => s.orgId === normalizedOrgId)
        .map((s) => s.id)
    );
    const logs: SessionLogData[] = [];
    for (const log of this.sessionLogs.values()) {
      if (
        log.athleteId === normalizedAthleteId &&
        orgSessionIds.has(log.sessionId)
      ) {
        logs.push(cloneSessionLog(log));
      }
    }
    logs.sort(compareSessionLogs);
    const bounded = logs.slice(0, take);
    await afterRead(bounded.map(cloneSessionLog), IN_MEMORY_TX_TOKEN);
    return bounded;
  }

  async listOwnSessionLogs(
    input: ListOwnSessionLogsInput
  ): Promise<SessionLogData[]> {
    const normalizedAthleteId = normalizeId(input.athleteId);
    const normalizedOrgId =
      input.orgId !== undefined ? normalizeId(input.orgId) : undefined;
    const take = normalizeSessionLogListLimit(input.limit);
    const orgSessionIds =
      normalizedOrgId !== undefined
        ? new Set(
            this.copiedSessions
              .filter((s) => s.orgId === normalizedOrgId)
              .map((s) => s.id)
          )
        : null;

    const logs: SessionLogData[] = [];
    for (const log of this.sessionLogs.values()) {
      if (
        log.athleteId === normalizedAthleteId &&
        (orgSessionIds === null || orgSessionIds.has(log.sessionId))
      ) {
        logs.push(cloneSessionLog(log));
      }
    }
    logs.sort(compareSessionLogs);
    return logs.slice(0, take);
  }
}
