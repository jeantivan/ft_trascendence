import "server-only";
import { forbidden, notFound } from "next/navigation";
import type { MembershipRole, PrismaClient, SessionType } from "@/generated/prisma/client";
import { formatMemberLabel } from "@/components/club/member-label";
import {
  type AnalyticsDateRangeFilter,
  type AnalyticsFilters,
  getDefaultAnalyticsFilters,
  parseDashboardAnalyticsFilters,
} from "@/lib/analytics/filters";
import {
  getAthleteWeeklyEvolution as realGetAthleteWeeklyEvolution,
  type WeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";
import { recordAudit as realRecordAudit } from "@/lib/gdpr/audit";
import { normalizeId } from "@/lib/org/schemas";
import { isDbId } from "@/lib/permissions/is-db-id";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import type { OrgRole } from "@/lib/permissions/org-role";
import { requireAuth as realRequireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole as realRequireOrgRole } from "@/lib/permissions/require-org-role";
import { prisma } from "@/lib/prisma";
import { firstSearchParam } from "@/lib/search-params";

export type DashboardClubOption = {
  id: string;
  name: string;
  role: MembershipRole;
  timezone: string;
};

export type DashboardAthleteOption = {
  id: string;
  nick: string | null;
  email: string;
  label: string;
  hasHealthConsent: boolean;
};

export type AthleteDashboardMetrics = {
  role: "athlete";
  orgId: string;
  athleteId: string;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution;
};

export type ManagerDashboardMetrics =
  | {
      role: "manager";
      orgId: string;
      athletes: DashboardAthleteOption[];
      selectedAthlete: DashboardAthleteOption;
      hasHealthConsent: boolean;
      evolution: WeeklyEvolution;
    }
  | {
      role: "manager";
      orgId: string;
      athletes: [];
      selectedAthlete: null;
      hasHealthConsent: false;
      evolution: null;
    };

export type ClubDashboardMetrics = AthleteDashboardMetrics | ManagerDashboardMetrics;

export type DashboardPageData =
  | { status: "admin" }
  | { status: "no-club" }
  | ({
      status: "athlete";
      clubs: DashboardClubOption[];
      activeClub: DashboardClubOption;
      filters: AnalyticsFilters;
      filterError: string | null;
    } & AthleteDashboardMetrics)
  | ({
      status: "manager";
      clubs: DashboardClubOption[];
      activeClub: DashboardClubOption;
      filters: AnalyticsFilters;
      filterError: string | null;
    } & ManagerDashboardMetrics);

export type DashboardPageParams = {
  orgId?: string | string[];
  athleteId?: string | string[];
  weeks?: string | string[];
  from?: string | string[];
  to?: string | string[];
  sessionType?: string | string[];
  referenceDate?: Date;
};

export type ClubDashboardMetricsOptions = {
  athleteId?: string | string[];
  filters?: AnalyticsFilters;
  referenceDate?: Date;
};

export type DashboardQueriesDeps = {
  db?: PrismaClient;
  requireAuth?: typeof realRequireAuth;
  requireOrgRole?: typeof realRequireOrgRole;
  recordAudit?: typeof realRecordAudit;
  getAthleteWeeklyEvolution?: typeof realGetAthleteWeeklyEvolution;
};

class DashboardNotFoundError extends Error {}
class DashboardForbiddenError extends Error {}

type ResolvedDeps = {
  db: PrismaClient;
  requireAuthFn: typeof realRequireAuth;
  requireOrgRoleFn: typeof realRequireOrgRole;
  recordAuditFn: typeof realRecordAudit;
  getAthleteWeeklyEvolutionFn: typeof realGetAthleteWeeklyEvolution;
};

function resolveDeps(deps?: DashboardQueriesDeps): ResolvedDeps {
  return {
    db: deps?.db ?? prisma,
    requireAuthFn: deps?.requireAuth ?? realRequireAuth,
    requireOrgRoleFn: deps?.requireOrgRole ?? realRequireOrgRole,
    recordAuditFn: deps?.recordAudit ?? realRecordAudit,
    getAthleteWeeklyEvolutionFn:
      deps?.getAthleteWeeklyEvolution ?? realGetAthleteWeeklyEvolution,
  };
}

function toAthleteOption(user: {
  id: string;
  nick: string | null;
  email: string;
  healthConsentAt: Date | null;
}): DashboardAthleteOption {
  return {
    id: user.id,
    nick: user.nick,
    email: user.email,
    label: formatMemberLabel({ nick: user.nick, email: user.email }),
    hasHealthConsent: user.healthConsentAt !== null,
  };
}

function toEvolutionFilterArgs(filters: AnalyticsFilters): {
  range: AnalyticsDateRangeFilter;
  sessionType?: SessionType;
} {
  const range: AnalyticsDateRangeFilter =
    filters.mode === "custom"
      ? { mode: "custom", from: filters.from, to: filters.to }
      : { mode: "preset", weeks: filters.weeks };
  return filters.sessionType !== undefined
    ? { range, sessionType: filters.sessionType }
    : { range };
}

async function loadAthleteDashboardMetrics(params: {
  orgId: string;
  userId: string;
  athleteIdParam?: string | string[];
  filters: AnalyticsFilters;
  referenceDate?: Date;
  resolvedDeps: ResolvedDeps;
}): Promise<AthleteDashboardMetrics> {
  const { orgId, userId, athleteIdParam, filters, referenceDate, resolvedDeps } = params;
  const { db, getAthleteWeeklyEvolutionFn } = resolvedDeps;
  const normalizedOrgId = normalizeId(orgId);
  const requestedAthleteId = firstSearchParam(athleteIdParam);

  // Anti-enumeration: Athletes can only read their own analytics; foreign or malformed IDs return 404.
  if (requestedAthleteId !== undefined && normalizeId(requestedAthleteId) !== normalizeId(userId)) {
    notFound();
  }

  const athleteRecord = await db.user.findUnique({
    where: { id: userId },
    select: { healthConsentAt: true },
  });
  if (!athleteRecord) {
    notFound();
  }

  const hasHealthConsent = athleteRecord.healthConsentAt !== null;
  const evolution = await getAthleteWeeklyEvolutionFn({
    athleteId: userId,
    orgId: normalizedOrgId,
    referenceDate,
    includeRpe: hasHealthConsent,
    ...toEvolutionFilterArgs(filters),
    db,
  });

  return {
    role: "athlete",
    orgId: normalizedOrgId,
    athleteId: userId,
    hasHealthConsent,
    evolution,
  };
}

async function loadManagerDashboardMetrics(params: {
  orgId: string;
  managerId: string;
  athleteIdParam?: string | string[];
  filters: AnalyticsFilters;
  referenceDate?: Date;
  resolvedDeps: ResolvedDeps;
}): Promise<ManagerDashboardMetrics> {
  const { orgId, managerId, athleteIdParam, filters, referenceDate, resolvedDeps } = params;
  const { db, recordAuditFn, getAthleteWeeklyEvolutionFn } = resolvedDeps;
  const normalizedOrgId = normalizeId(orgId);
  const requestedAthleteId = firstSearchParam(athleteIdParam);

  if (requestedAthleteId !== undefined && !isDbId(requestedAthleteId)) {
    notFound();
  }

  // Re-verify Manager membership, read Athlete data, and log any RPE read atomically.
  // Sentinel errors are translated outside try/catch so Next.js notFound()/forbidden() are never swallowed.
  try {
    return await db.$transaction(async (tx) => {
      const actorMembership = await tx.membership.findUnique({
        where: {
          userId_orgId: {
            userId: managerId,
            orgId: normalizedOrgId,
          },
        },
        select: { role: true },
      });
      if (!actorMembership) {
        throw new DashboardNotFoundError();
      }
      if (actorMembership.role !== "manager") {
        throw new DashboardForbiddenError();
      }

      const athleteMemberships = await tx.membership.findMany({
        where: { orgId: normalizedOrgId, role: "athlete" },
        orderBy: [
          { joinedAt: "asc" },
          { user: { nick: "asc" } },
          { user: { email: "asc" } },
          { userId: "asc" },
        ],
        select: {
          user: {
            select: {
              id: true,
              nick: true,
              email: true,
              healthConsentAt: true,
            },
          },
        },
      });

      const athletes = athleteMemberships.map((membership) => toAthleteOption(membership.user));

      let selectedAthlete: DashboardAthleteOption | null;
      if (requestedAthleteId !== undefined) {
        const normalizedRequestedAthleteId = normalizeId(requestedAthleteId);
        selectedAthlete =
          athletes.find((athlete) => normalizeId(athlete.id) === normalizedRequestedAthleteId) ??
          null;
        if (selectedAthlete === null) {
          throw new DashboardNotFoundError();
        }
      } else {
        selectedAthlete = athletes[0] ?? null;
      }

      if (selectedAthlete === null) {
        return {
          role: "manager",
          orgId: normalizedOrgId,
          athletes: [],
          selectedAthlete: null,
          hasHealthConsent: false,
          evolution: null,
        };
      }

      const hasHealthConsent = selectedAthlete.hasHealthConsent;
      const evolution = await getAthleteWeeklyEvolutionFn({
        athleteId: selectedAthlete.id,
        orgId: normalizedOrgId,
        referenceDate,
        includeRpe: hasHealthConsent,
        ...toEvolutionFilterArgs(filters),
        db: tx,
      });

      const hasRpeLogsInWindow =
        hasHealthConsent && evolution.weeks.some((week) => week.averageRpe !== null);

      if (hasRpeLogsInWindow) {
        await recordAuditFn(tx, {
          actorId: managerId,
          actorRole: "manager",
          subjectId: selectedAthlete.id,
          action: "read",
          resource: "session_log",
          resourceId: null,
        });
      }

      return {
        role: "manager",
        orgId: normalizedOrgId,
        athletes,
        selectedAthlete,
        hasHealthConsent,
        evolution,
      };
    });
  } catch (error) {
    if (error instanceof DashboardNotFoundError) {
      notFound();
    }
    if (error instanceof DashboardForbiddenError) {
      forbidden();
    }
    throw error;
  }
}

async function loadRoleDashboardMetrics(params: {
  orgId: string;
  userId: string;
  role: OrgRole;
  athleteIdParam?: string | string[];
  filters: AnalyticsFilters;
  referenceDate?: Date;
  resolvedDeps: ResolvedDeps;
}): Promise<ClubDashboardMetrics> {
  const { orgId, userId, role, athleteIdParam, filters, referenceDate, resolvedDeps } = params;

  if (role === "athlete") {
    return loadAthleteDashboardMetrics({
      orgId,
      userId,
      athleteIdParam,
      filters,
      referenceDate,
      resolvedDeps,
    });
  }

  if (role === "manager") {
    return loadManagerDashboardMetrics({
      orgId,
      managerId: userId,
      athleteIdParam,
      filters,
      referenceDate,
      resolvedDeps,
    });
  }

  forbidden();
}

/**
 * Loads `/dashboard` SSR data authorized by real DB role and records Manager RPE reads in AuditLog (#364, #439).
 */
export async function getDashboardPageData(
  params?: DashboardPageParams,
  deps?: DashboardQueriesDeps,
): Promise<DashboardPageData> {
  const resolvedDeps = resolveDeps(deps);

  // Outside try/catch: requireAuth redirects by throwing
  const user = await resolvedDeps.requireAuthFn();
  if (user.roleGlobal === "admin") {
    return { status: "admin" };
  }

  const requestedOrgId = firstSearchParam(params?.orgId);
  // Outside try/catch: requireOrgRole redirects, 404s or 403s by throwing
  let checked = requestedOrgId
    ? await resolvedDeps.requireOrgRoleFn(requestedOrgId, ORG_ROLES["sessionMetrics.read"])
    : undefined;

  const memberships = await resolvedDeps.db.membership.findMany({
    where: { userId: user.id },
    select: {
      orgId: true,
      role: true,
      organization: { select: { name: true, timezone: true } },
    },
    orderBy: [{ organization: { name: "asc" } }, { orgId: "asc" }],
  });

  if (memberships.length === 0) {
    return { status: "no-club" };
  }

  const clubs: DashboardClubOption[] = memberships.map((membership) => ({
    id: membership.orgId,
    name: membership.organization.name,
    role: membership.role,
    timezone: membership.organization.timezone,
  }));

  const activeOrgId = requestedOrgId ?? memberships[0].orgId;
  if (!checked) {
    // Outside try/catch: requireOrgRole redirects, 404s or 403s by throwing
    checked = await resolvedDeps.requireOrgRoleFn(activeOrgId, ORG_ROLES["sessionMetrics.read"]);
  }

  const activeClub = clubs.find((club) => normalizeId(club.id) === normalizeId(activeOrgId));
  if (!activeClub) {
    notFound();
  }

  const parsedFilters = parseDashboardAnalyticsFilters({
    weeks: params?.weeks,
    from: params?.from,
    to: params?.to,
    sessionType: params?.sessionType,
  });

  const metrics = await loadRoleDashboardMetrics({
    orgId: activeClub.id,
    userId: checked.user.id,
    role: checked.role,
    athleteIdParam: params?.athleteId,
    filters: parsedFilters.filters,
    referenceDate: params?.referenceDate,
    resolvedDeps,
  });

  if (metrics.role === "athlete") {
    return {
      status: "athlete",
      clubs,
      activeClub,
      filters: parsedFilters.filters,
      filterError: parsedFilters.invalidParamsMessage,
      ...metrics,
    };
  }

  return {
    status: "manager",
    clubs,
    activeClub,
    filters: parsedFilters.filters,
    filterError: parsedFilters.invalidParamsMessage,
    ...metrics,
  };
}

/**
 * Loads protected club analytics metrics for a specific club (`orgId`) after verifying real DB role (#364, #439).
 */
export async function getClubDashboardMetrics(
  orgId: string,
  options?: ClubDashboardMetricsOptions,
  deps?: DashboardQueriesDeps,
): Promise<ClubDashboardMetrics> {
  const resolvedDeps = resolveDeps(deps);

  // Outside try/catch: requireAuth redirects by throwing
  const actor = await resolvedDeps.requireAuthFn();
  if (actor.roleGlobal === "admin") {
    forbidden();
  }

  // Outside try/catch: requireOrgRole redirects, 404s or 403s by throwing
  const { user, role } = await resolvedDeps.requireOrgRoleFn(
    orgId,
    ORG_ROLES["sessionMetrics.read"],
  );

  return loadRoleDashboardMetrics({
    orgId,
    userId: user.id,
    role,
    athleteIdParam: options?.athleteId,
    filters: options?.filters ?? getDefaultAnalyticsFilters(),
    referenceDate: options?.referenceDate,
    resolvedDeps,
  });
}
