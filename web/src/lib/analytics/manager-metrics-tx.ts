import "server-only";
import type { PrismaClient, SessionType } from "@/generated/prisma/client";
import { formatMemberLabel } from "@/components/club/member-label";
import {
  type AnalyticsDateRangeFilter,
  type AnalyticsFilters,
  extractAnalyticsDateRange,
} from "@/lib/analytics/filters";
import type {
  getAthleteWeeklyEvolution as realGetAthleteWeeklyEvolution,
  WeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";
import type { recordAudit as realRecordAudit } from "@/lib/gdpr/audit";
import { normalizeId } from "@/lib/org/schemas";
import { isDbId } from "@/lib/permissions/is-db-id";

export type DashboardAthleteOption = {
  id: string;
  nick: string | null;
  email: string;
  label: string;
  hasHealthConsent: boolean;
};

export class AnalyticsNotFoundError extends Error {}
export class AnalyticsForbiddenError extends Error {}

export function toEvolutionFilterArgs(filters: AnalyticsFilters): {
  range: AnalyticsDateRangeFilter;
  sessionType?: SessionType;
} {
  const range = extractAnalyticsDateRange(filters);
  return filters.sessionType !== undefined
    ? { range, sessionType: filters.sessionType }
    : { range };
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

export type ManagerAnalyticsTxResult =
  | {
      organization: { id: string; timezone: string } | null;
      athletes: DashboardAthleteOption[];
      selectedAthlete: DashboardAthleteOption;
      hasHealthConsent: boolean;
      evolution: WeeklyEvolution;
    }
  | {
      organization: { id: string; timezone: string } | null;
      athletes: [];
      selectedAthlete: null;
      hasHealthConsent: false;
      evolution: null;
    };

/**
 * Shared atomic transaction for Manager analytics reads (`/dashboard` SSR and
 * `GET /api/analytics/export`): re-verifies Manager membership, resolves the
 * target Athlete, loads weekly evolution without selecting RPE when consent is
 * absent, and writes `AuditLog` in the same transaction when RPE is returned.
 *
 * Throws `AnalyticsNotFoundError` / `AnalyticsForbiddenError` so each caller
 * can translate them (`notFound()`/`forbidden()` in pages, `404`/`403` in APIs).
 */
export async function loadManagerAnalyticsInTransaction(params: {
  orgId: string;
  managerId: string;
  requestedAthleteId?: string;
  filters: AnalyticsFilters;
  referenceDate?: Date;
  includeOrganization?: boolean;
  db: PrismaClient;
  getAthleteWeeklyEvolutionFn: typeof realGetAthleteWeeklyEvolution;
  recordAuditFn: typeof realRecordAudit;
}): Promise<ManagerAnalyticsTxResult> {
  const {
    orgId,
    managerId,
    requestedAthleteId,
    filters,
    referenceDate,
    includeOrganization = false,
    db,
    getAthleteWeeklyEvolutionFn,
    recordAuditFn,
  } = params;
  const normalizedOrgId = normalizeId(orgId);

  if (requestedAthleteId !== undefined && !isDbId(requestedAthleteId)) {
    throw new AnalyticsNotFoundError();
  }

  return db.$transaction(async (tx) => {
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
      throw new AnalyticsNotFoundError();
    }
    if (actorMembership.role !== "manager") {
      throw new AnalyticsForbiddenError();
    }

    let organization: { id: string; timezone: string } | null = null;
    if (includeOrganization) {
      organization = await tx.organization.findUnique({
        where: { id: normalizedOrgId },
        select: { id: true, timezone: true },
      });
      if (!organization) {
        throw new AnalyticsNotFoundError();
      }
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
        throw new AnalyticsNotFoundError();
      }
    } else {
      selectedAthlete = athletes[0] ?? null;
    }

    if (selectedAthlete === null) {
      return {
        organization,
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
      organization,
      athletes,
      selectedAthlete,
      hasHealthConsent,
      evolution,
    };
  });
}
