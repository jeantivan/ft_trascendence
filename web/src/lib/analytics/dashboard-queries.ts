import "server-only";
import { forbidden, notFound } from "next/navigation";
import type { MembershipRole, PrismaClient } from "@/generated/prisma/client";
import { formatMemberLabel } from "@/components/club/member-label";
import {
  getAthleteWeeklyEvolution as realGetAthleteWeeklyEvolution,
  type WeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";
import { recordAudit as realRecordAudit } from "@/lib/gdpr/audit";
import { normalizeId } from "@/lib/org/schemas";
import { isDbId } from "@/lib/permissions/is-db-id";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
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

export type ManagerDashboardMetrics = {
  role: "manager";
  orgId: string;
  athletes: DashboardAthleteOption[];
  selectedAthlete: DashboardAthleteOption | null;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution | null;
};

export type ClubDashboardMetrics = AthleteDashboardMetrics | ManagerDashboardMetrics;

export type DashboardPageData =
  | { status: "admin" }
  | { status: "no-club" }
  | ({
      status: "athlete";
      clubs: DashboardClubOption[];
      activeClub: DashboardClubOption;
    } & AthleteDashboardMetrics)
  | ({
      status: "manager";
      clubs: DashboardClubOption[];
      activeClub: DashboardClubOption;
    } & ManagerDashboardMetrics);

export type DashboardPageParams = {
  orgId?: string | string[];
  athleteId?: string | string[];
  referenceDate?: Date;
};

export type ClubDashboardMetricsOptions = {
  athleteId?: string | string[];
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

async function loadAthleteDashboardMetrics(params: {
  orgId: string;
  userId: string;
  athleteIdParam?: string | string[];
  referenceDate?: Date;
  db: PrismaClient;
  getAthleteWeeklyEvolutionFn: typeof realGetAthleteWeeklyEvolution;
}): Promise<AthleteDashboardMetrics> {
  const { orgId, userId, athleteIdParam, referenceDate, db, getAthleteWeeklyEvolutionFn } = params;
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
  referenceDate?: Date;
  db: PrismaClient;
  recordAuditFn: typeof realRecordAudit;
  getAthleteWeeklyEvolutionFn: typeof realGetAthleteWeeklyEvolution;
}): Promise<ManagerDashboardMetrics> {
  const {
    orgId,
    managerId,
    athleteIdParam,
    referenceDate,
    db,
    recordAuditFn,
    getAthleteWeeklyEvolutionFn,
  } = params;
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
        const targetMembership = await tx.membership.findUnique({
          where: {
            userId_orgId: {
              userId: normalizeId(requestedAthleteId),
              orgId: normalizedOrgId,
            },
          },
          select: {
            role: true,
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
        if (!targetMembership || targetMembership.role !== "athlete") {
          throw new DashboardNotFoundError();
        }
        selectedAthlete = toAthleteOption(targetMembership.user);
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

/**
 * Loads `/dashboard` SSR data authorized by real DB role and records Manager RPE reads in AuditLog (#364).
 */
export async function getDashboardPageData(
  params?: DashboardPageParams,
  deps?: DashboardQueriesDeps,
): Promise<DashboardPageData> {
  const db = deps?.db ?? prisma;
  const requireAuthFn = deps?.requireAuth ?? realRequireAuth;
  const requireOrgRoleFn = deps?.requireOrgRole ?? realRequireOrgRole;
  const recordAuditFn = deps?.recordAudit ?? realRecordAudit;
  const getAthleteWeeklyEvolutionFn =
    deps?.getAthleteWeeklyEvolution ?? realGetAthleteWeeklyEvolution;

  // Outside try/catch: requireAuth redirects by throwing
  const user = await requireAuthFn();
  if (user.roleGlobal === "admin") {
    return { status: "admin" };
  }

  const requestedOrgId = firstSearchParam(params?.orgId);
  // Outside try/catch: requireOrgRole redirects, 404s or 403s by throwing
  let checked = requestedOrgId
    ? await requireOrgRoleFn(requestedOrgId, ORG_ROLES["sessionMetrics.read"])
    : undefined;

  const memberships = await db.membership.findMany({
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
    checked = await requireOrgRoleFn(activeOrgId, ORG_ROLES["sessionMetrics.read"]);
  }

  const activeClub = clubs.find((club) => normalizeId(club.id) === normalizeId(activeOrgId));
  if (!activeClub) {
    notFound();
  }

  if (checked.role === "athlete") {
    const metrics = await loadAthleteDashboardMetrics({
      orgId: activeClub.id,
      userId: checked.user.id,
      athleteIdParam: params?.athleteId,
      referenceDate: params?.referenceDate,
      db,
      getAthleteWeeklyEvolutionFn,
    });
    return {
      status: "athlete",
      clubs,
      activeClub,
      ...metrics,
    };
  }

  if (checked.role === "manager") {
    const metrics = await loadManagerDashboardMetrics({
      orgId: activeClub.id,
      managerId: checked.user.id,
      athleteIdParam: params?.athleteId,
      referenceDate: params?.referenceDate,
      db,
      recordAuditFn,
      getAthleteWeeklyEvolutionFn,
    });
    return {
      status: "manager",
      clubs,
      activeClub,
      ...metrics,
    };
  }

  forbidden();
}

/**
 * Loads protected club analytics metrics for a specific club (`orgId`) after verifying real DB role (#364).
 */
export async function getClubDashboardMetrics(
  orgId: string,
  options?: ClubDashboardMetricsOptions,
  deps?: DashboardQueriesDeps,
): Promise<ClubDashboardMetrics> {
  const db = deps?.db ?? prisma;
  const requireAuthFn = deps?.requireAuth ?? realRequireAuth;
  const requireOrgRoleFn = deps?.requireOrgRole ?? realRequireOrgRole;
  const recordAuditFn = deps?.recordAudit ?? realRecordAudit;
  const getAthleteWeeklyEvolutionFn =
    deps?.getAthleteWeeklyEvolution ?? realGetAthleteWeeklyEvolution;

  // Outside try/catch: requireAuth redirects by throwing
  const actor = await requireAuthFn();
  if (actor.roleGlobal === "admin") {
    forbidden();
  }

  // Outside try/catch: requireOrgRole redirects, 404s or 403s by throwing
  const { user, role } = await requireOrgRoleFn(orgId, ORG_ROLES["sessionMetrics.read"]);

  if (role === "athlete") {
    return loadAthleteDashboardMetrics({
      orgId,
      userId: user.id,
      athleteIdParam: options?.athleteId,
      referenceDate: options?.referenceDate,
      db,
      getAthleteWeeklyEvolutionFn,
    });
  }

  if (role === "manager") {
    return loadManagerDashboardMetrics({
      orgId,
      managerId: user.id,
      athleteIdParam: options?.athleteId,
      referenceDate: options?.referenceDate,
      db,
      recordAuditFn,
      getAthleteWeeklyEvolutionFn,
    });
  }

  forbidden();
}
