import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  buildAnalyticsExportHeaders,
  parseAnalyticsExportParams,
  serializeAnalyticsCsv,
  serializeAnalyticsJson,
} from "@/lib/analytics/export-format";
import {
  AnalyticsForbiddenError,
  AnalyticsNotFoundError,
  loadManagerAnalyticsInTransaction,
  toEvolutionFilterArgs,
} from "@/lib/analytics/manager-metrics-tx";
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
    try {
      const result = await loadManagerAnalyticsInTransaction({
        orgId,
        managerId: auth.user.id,
        requestedAthleteId,
        filters,
        referenceDate,
        includeOrganization: true,
        db,
        getAthleteWeeklyEvolutionFn,
        recordAuditFn,
      });

      if (
        result.selectedAthlete === null ||
        result.evolution === null ||
        result.organization === null
      ) {
        return Response.json({ error: "Not Found" }, { status: 404 });
      }

      loaded = {
        organization: result.organization,
        hasHealthConsent: result.hasHealthConsent,
        evolution: result.evolution,
      };
    } catch (error) {
      if (error instanceof AnalyticsNotFoundError) {
        return Response.json({ error: "Not Found" }, { status: 404 });
      }
      if (error instanceof AnalyticsForbiddenError) {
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
