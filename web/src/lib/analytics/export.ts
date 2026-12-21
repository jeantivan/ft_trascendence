import "server-only";
import type { PrismaClient, SessionType } from "@/generated/prisma/client";
import {
  buildAnalyticsExportHeaders,
  parseAnalyticsExportParams,
  serializeAnalyticsCsv,
  serializeAnalyticsJson,
} from "@/lib/analytics/export-format";
import {
  type AnalyticsDateRangeFilter,
  type AnalyticsFilters,
  extractAnalyticsDateRange,
} from "@/lib/analytics/filters";
import {
  getAthleteWeeklyEvolution as realGetAthleteWeeklyEvolution,
  type WeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";
import { recordAudit as realRecordAudit } from "@/lib/gdpr/audit";
import { normalizeId } from "@/lib/org/schemas";
import { isDbId } from "@/lib/permissions/is-db-id";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireApiAuth as realRequireApiAuth } from "@/lib/permissions/require-api-auth";
import { requireApiOrgRole as realRequireApiOrgRole } from "@/lib/permissions/require-api-org-role";
import { prisma } from "@/lib/prisma";

export type AnalyticsExportDeps = {
  db?: PrismaClient;
  requireApiAuth?: typeof realRequireApiAuth;
  requireApiOrgRole?: typeof realRequireApiOrgRole;
  getAthleteWeeklyEvolution?: typeof realGetAthleteWeeklyEvolution;
  recordAudit?: typeof realRecordAudit;
  now?: () => Date;
};

class ExportNotFoundError extends Error {}
class ExportForbiddenError extends Error {}

function toEvolutionFilterArgs(filters: AnalyticsFilters): {
  range: AnalyticsDateRangeFilter;
  sessionType?: SessionType;
} {
  const range = extractAnalyticsDateRange(filters);
  return filters.sessionType !== undefined
    ? { range, sessionType: filters.sessionType }
    : { range };
}

type ExportLoadResult = {
  organization: { id: string; timezone: string };
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution;
};

/**
 * Handles GET /api/analytics/export (#440): validates filters, enforces live DB
 * permissions and health consent, records Manager RPE reads in AuditLog inside
 * the same transaction, and returns CSV or JSON with strict no-store headers.
 */
export async function handleAnalyticsExportRequest(
  request: Request,
  deps?: AnalyticsExportDeps,
): Promise<Response> {
  const db = deps?.db ?? prisma;
  const requireApiAuthFn = deps?.requireApiAuth ?? realRequireApiAuth;
  const requireApiOrgRoleFn = deps?.requireApiOrgRole ?? realRequireApiOrgRole;
  const getAthleteWeeklyEvolutionFn =
    deps?.getAthleteWeeklyEvolution ?? realGetAthleteWeeklyEvolution;
  const recordAuditFn = deps?.recordAudit ?? realRecordAudit;
  const nowFn = deps?.now ?? (() => new Date());

  const actor = await requireApiAuthFn();
  if (actor instanceof Response) {
    return actor;
  }
  if (actor.roleGlobal === "admin") {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = parseAnalyticsExportParams(new URL(request.url).searchParams);
  if (!parsed.success) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const auth = await requireApiOrgRoleFn(
    parsed.data.orgId,
    ORG_ROLES["sessionMetrics.read"],
  );
  if (auth instanceof Response) {
    return auth;
  }

  const orgId = normalizeId(parsed.data.orgId);
  const { format, athleteId: requestedAthleteId, filters } = parsed.data;
  const referenceDate = nowFn();

  let loaded: ExportLoadResult;

  if (auth.role === "athlete") {
    // Anti-enumeration: foreign or malformed athleteId returns 404.
    if (
      requestedAthleteId !== undefined &&
      (!isDbId(requestedAthleteId) ||
        normalizeId(requestedAthleteId) !== normalizeId(auth.user.id))
    ) {
      return Response.json({ error: "Not Found" }, { status: 404 });
    }

    const [organization, athleteRecord] = await Promise.all([
      db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, timezone: true },
      }),
      db.user.findUnique({
        where: { id: auth.user.id },
        select: { healthConsentAt: true },
      }),
    ]);

    if (!organization || !athleteRecord) {
      return Response.json({ error: "Not Found" }, { status: 404 });
    }

    const hasHealthConsent = athleteRecord.healthConsentAt !== null;
    const evolution = await getAthleteWeeklyEvolutionFn({
      athleteId: auth.user.id,
      orgId,
      referenceDate,
      includeRpe: hasHealthConsent,
      ...toEvolutionFilterArgs(filters),
      db,
    });

    loaded = { organization, hasHealthConsent, evolution };
  } else if (auth.role === "manager") {
    if (requestedAthleteId !== undefined && !isDbId(requestedAthleteId)) {
      return Response.json({ error: "Not Found" }, { status: 404 });
    }

    try {
      loaded = await db.$transaction(async (tx) => {
        const actorMembership = await tx.membership.findUnique({
          where: {
            userId_orgId: {
              userId: auth.user.id,
              orgId,
            },
          },
          select: { role: true },
        });
        if (!actorMembership) {
          throw new ExportNotFoundError();
        }
        if (actorMembership.role !== "manager") {
          throw new ExportForbiddenError();
        }

        const organization = await tx.organization.findUnique({
          where: { id: orgId },
          select: { id: true, timezone: true },
        });
        if (!organization) {
          throw new ExportNotFoundError();
        }

        const athleteMemberships = await tx.membership.findMany({
          where: { orgId, role: "athlete" },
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
                healthConsentAt: true,
              },
            },
          },
        });

        const athletes = athleteMemberships.map((m) => m.user);
        const selectedAthlete =
          requestedAthleteId !== undefined
            ? (athletes.find(
                (athlete) =>
                  normalizeId(athlete.id) === normalizeId(requestedAthleteId),
              ) ?? null)
            : (athletes[0] ?? null);

        if (selectedAthlete === null) {
          throw new ExportNotFoundError();
        }

        const hasHealthConsent = selectedAthlete.healthConsentAt !== null;
        const evolution = await getAthleteWeeklyEvolutionFn({
          athleteId: selectedAthlete.id,
          orgId,
          referenceDate,
          includeRpe: hasHealthConsent,
          ...toEvolutionFilterArgs(filters),
          db: tx,
        });

        const hasRpeLogsInWindow =
          hasHealthConsent &&
          evolution.weeks.some((week) => week.averageRpe !== null);

        if (hasRpeLogsInWindow) {
          await recordAuditFn(tx, {
            actorId: auth.user.id,
            actorRole: "manager",
            subjectId: selectedAthlete.id,
            action: "read",
            resource: "session_log",
            resourceId: null,
          });
        }

        return { organization, hasHealthConsent, evolution };
      });
    } catch (error) {
      if (error instanceof ExportNotFoundError) {
        return Response.json({ error: "Not Found" }, { status: 404 });
      }
      if (error instanceof ExportForbiddenError) {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
      throw error;
    }
  } else {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const body =
    format === "json"
      ? serializeAnalyticsJson({
          exportedAt: referenceDate,
          organization: loaded.organization,
          filters,
          hasHealthConsent: loaded.hasHealthConsent,
          evolution: loaded.evolution,
        })
      : serializeAnalyticsCsv(loaded.evolution, loaded.hasHealthConsent);

  const headers = buildAnalyticsExportHeaders(format, referenceDate);
  return new Response(body, { status: 200, headers });
}
