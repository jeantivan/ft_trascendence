import "server-only";
import { notFound } from "next/navigation";
import type { SessionOrigin, SessionType } from "@/generated/prisma/client";
import { formatMemberLabel } from "@/components/club/member-label";
import { normalizeId } from "@/lib/org/schemas";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { prisma } from "@/lib/prisma";
import { formatClubCalendarDate } from "@/lib/time/club-time";
import { trainingRepository } from "./prisma-training-repository";
import { TrainingService } from "./training-service";
import type { TrainingSessionData, TrainingTemplateData } from "./types";

export interface ClubOption {
  id: string;
  name: string;
}

export interface GroupOption {
  id: string;
  name: string;
  level: string | null;
  objective: string | null;
}

export interface AthleteOption {
  id: string;
  label: string;
  groupIds: string[];
}

export type AthleteSessionStatus = "pending" | "completed" | "incomplete";

export interface ScheduleSessionItem {
  id: string;
  orgId: string;
  origin: SessionOrigin;
  sessionType: SessionType;
  targetDistanceM: number | null;
  targetDurationS: number | null;
  targetPaceSPerKm: number | null;
  scheduledDate: string;
  groupId: string | null;
  groupName: string | null;
  athleteId: string | null;
  athleteLabel: string | null;
  customizesSessionId: string | null;
  athleteStatus: AthleteSessionStatus | null;
  hasLogs: boolean;
  loggedAthleteIds: string[];
  customizedAthleteIds: string[];
  hasActiveEvent: boolean;
}

export type TrainingPageData =
  | { status: "no-club" }
  | {
      status: "ready";
      clubs: ClubOption[];
      activeClub: ClubOption;
      role: "manager" | "athlete";
      templates: TrainingTemplateData[];
      groups: GroupOption[];
      athletes: AthleteOption[];
      sessions: ScheduleSessionItem[];
      defaultStartDate: string;
      clubTimezone: string;
      hasHealthConsent: boolean;
    };

const trainingService = new TrainingService(trainingRepository);

function normalizeOrgIdParam(orgIdParam?: string | string[]): string | undefined {
  const raw = Array.isArray(orgIdParam) ? orgIdParam[0] : orgIdParam;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

async function requireTemplateReadRole(orgId: string): Promise<"manager" | "athlete"> {
  const { role } = await requireOrgRole(orgId, ORG_ROLES["trainingTemplate.read"]);
  return role === "manager" ? "manager" : "athlete";
}

async function loadClubAthletes(orgId: string): Promise<AthleteOption[]> {
  const rows = await prisma.membership.findMany({
    where: { orgId, role: "athlete" },
    select: {
      userId: true,
      user: {
        select: {
          nick: true,
          email: true,
          groupMemberships: {
            where: { group: { orgId } },
            select: { groupId: true },
          },
        },
      },
    },
    orderBy: [{ user: { nick: "asc" } }, { user: { email: "asc" } }, { userId: "asc" }],
  });

  return rows.map((row) => ({
    id: row.userId,
    label: formatMemberLabel({
      nick: row.user.nick,
      email: row.user.email,
    }),
    groupIds: row.user.groupMemberships.map((gm) => gm.groupId),
  }));
}

function toBaseScheduleItem(
  session: TrainingSessionData,
  timezone: string,
  groupNameById: ReadonlyMap<string, string>,
) {
  return {
    id: session.id,
    orgId: session.orgId,
    origin: session.origin,
    sessionType: session.sessionType,
    targetDistanceM: session.targetDistanceM,
    targetDurationS: session.targetDurationS,
    targetPaceSPerKm: session.targetPaceSPerKm,
    scheduledDate: formatClubCalendarDate(session.scheduledAt, timezone),
    groupId: session.groupId,
    groupName: session.groupId ? (groupNameById.get(session.groupId) ?? null) : null,
    athleteId: session.athleteId,
    customizesSessionId: session.customizesSessionId,
  };
}

async function enrichScheduleSessions(params: {
  role: "manager" | "athlete";
  userId: string;
  orgId: string;
  timezone: string;
  rawSessions: TrainingSessionData[];
  groups: GroupOption[];
  athletes: AthleteOption[];
}): Promise<ScheduleSessionItem[]> {
  const { role, userId, orgId, timezone, rawSessions, groups, athletes } = params;
  if (rawSessions.length === 0) {
    return [];
  }

  const sessionIds = rawSessions.map((s) => s.id);
  const groupNameById = new Map<string, string>();
  for (const group of groups) {
    groupNameById.set(group.id, group.name);
  }

  const athleteLabelById = new Map<string, string>();
  for (const athlete of athletes) {
    athleteLabelById.set(athlete.id, athlete.label);
  }

  if (role === "athlete") {
    const neededGroupIds = new Set<string>();
    for (const session of rawSessions) {
      if (session.groupId && !groupNameById.has(session.groupId)) {
        neededGroupIds.add(session.groupId);
      }
    }

    const [groupRows, ownLogs] = await Promise.all([
      neededGroupIds.size > 0
        ? prisma.group.findMany({
            where: { orgId, id: { in: Array.from(neededGroupIds) } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      // Data minimization: select only sessionId + completed (never rpe or extra).
      prisma.sessionLog.findMany({
        where: { athleteId: userId, sessionId: { in: sessionIds } },
        select: { sessionId: true, completed: true },
      }),
    ]);

    for (const group of groupRows) {
      groupNameById.set(group.id, group.name);
    }

    const statusBySessionId = new Map<string, AthleteSessionStatus>();
    for (const log of ownLogs) {
      statusBySessionId.set(log.sessionId, log.completed ? "completed" : "incomplete");
    }

    return rawSessions.map((session) => {
      const athleteStatus = statusBySessionId.get(session.id) ?? "pending";
      return {
        ...toBaseScheduleItem(session, timezone, groupNameById),
        athleteLabel: null,
        athleteStatus,
        hasLogs: athleteStatus !== "pending",
        loggedAthleteIds: [],
        customizedAthleteIds: [],
        hasActiveEvent: false,
      };
    });
  }

  // Manager: check only existence of logs (never rpe) and active linked Events.
  const [logRows, eventRows] = await Promise.all([
    prisma.sessionLog.findMany({
      where: { sessionId: { in: sessionIds } },
      select: { sessionId: true, athleteId: true },
    }),
    prisma.event.findMany({
      where: { sessionId: { in: sessionIds }, cancelledAt: null },
      select: { sessionId: true },
    }),
  ]);

  const loggedAthletesBySession = new Map<string, string[]>();
  for (const row of logRows) {
    const list = loggedAthletesBySession.get(row.sessionId) ?? [];
    if (!list.includes(row.athleteId)) {
      list.push(row.athleteId);
    }
    loggedAthletesBySession.set(row.sessionId, list);
  }

  const customizedAthletesBySession = new Map<string, string[]>();
  for (const session of rawSessions) {
    if (
      session.origin === "customized" &&
      session.customizesSessionId !== null &&
      session.athleteId !== null
    ) {
      const list = customizedAthletesBySession.get(session.customizesSessionId) ?? [];
      if (!list.includes(session.athleteId)) {
        list.push(session.athleteId);
      }
      customizedAthletesBySession.set(session.customizesSessionId, list);
    }
  }

  const activeEventSessionIds = new Set<string>();
  for (const row of eventRows) {
    if (row.sessionId) {
      activeEventSessionIds.add(row.sessionId);
    }
  }

  return rawSessions.map((session) => {
    const loggedAthleteIds = loggedAthletesBySession.get(session.id) ?? [];
    return {
      ...toBaseScheduleItem(session, timezone, groupNameById),
      athleteLabel: session.athleteId
        ? (athleteLabelById.get(session.athleteId) ?? "Atleta")
        : null,
      athleteStatus: null,
      hasLogs: loggedAthleteIds.length > 0,
      loggedAthleteIds,
      customizedAthleteIds: customizedAthletesBySession.get(session.id) ?? [],
      hasActiveEvent: activeEventSessionIds.has(session.id),
    };
  });
}

export async function getTrainingPageData(
  orgIdParam?: string | string[],
): Promise<TrainingPageData> {
  const user = await requireAuth();
  const requestedOrgId = normalizeOrgIdParam(orgIdParam);

  let activeOrgId = requestedOrgId;
  let checkedRole: "manager" | "athlete" | undefined;

  if (activeOrgId) {
    checkedRole = await requireTemplateReadRole(activeOrgId);
  }

  const memberships = await prisma.membership.findMany({
    where: { userId: user.id },
    select: {
      orgId: true,
      organization: { select: { name: true, timezone: true } },
    },
    orderBy: { organization: { name: "asc" } },
  });

  if (memberships.length === 0) {
    return { status: "no-club" };
  }

  const clubs: ClubOption[] = memberships.map((m) => ({
    id: m.orgId,
    name: m.organization.name,
  }));

  if (!activeOrgId) {
    activeOrgId = clubs[0].id;
    checkedRole = await requireTemplateReadRole(activeOrgId);
  }

  const normalizedActiveId = normalizeId(activeOrgId);
  const activeMembership = memberships.find(
    (m) => normalizeId(m.orgId) === normalizedActiveId,
  );
  if (!activeMembership) {
    notFound();
  }

  const activeClub: ClubOption = {
    id: activeMembership.orgId,
    name: activeMembership.organization.name,
  };
  const role = checkedRole ?? "athlete";
  const timezone = activeMembership.organization.timezone;
  const defaultStartDate = formatClubCalendarDate(new Date(), timezone);

  const [templates, groups, athletes, rawSessions, userHealthConsent] = await Promise.all([
    trainingService.listTemplates(user.id, activeClub.id),
    role === "manager"
      ? prisma.group.findMany({
          where: { orgId: activeClub.id },
          select: { id: true, name: true, level: true, objective: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    role === "manager" ? loadClubAthletes(activeClub.id) : Promise.resolve([]),
    role === "manager"
      ? trainingService.listClubSessions(user.id, activeClub.id)
      : trainingService.getAthleteSchedule(user.id, activeClub.id),
    role === "athlete"
      ? prisma.user.findUnique({
          where: { id: user.id },
          select: { healthConsentAt: true },
        })
      : Promise.resolve(null),
  ]);

  const sessions = await enrichScheduleSessions({
    role,
    userId: user.id,
    orgId: activeClub.id,
    timezone,
    rawSessions,
    groups,
    athletes,
  });

  return {
    status: "ready",
    clubs,
    activeClub,
    role,
    templates,
    groups,
    athletes,
    sessions,
    defaultStartDate,
    clubTimezone: timezone,
    hasHealthConsent: userHealthConsent?.healthConsentAt != null,
  };
}
