import {
  type AnalyticsExportFormat,
  analyticsExportFormatSchema,
  type AnalyticsFilters,
  parseStrictAnalyticsFilters,
} from "@/lib/analytics/filters";
import type {
  SessionTypeDistributionItem,
  WeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import { type CsvCell, toCsv } from "@/lib/gdpr/export/csv";
import { addCalendarDays, formatCalendarDay } from "@/lib/time/club-time";
import { parseIsoCalendarDay } from "@/lib/training/units";

export type ParsedAnalyticsExportParams = {
  orgId: string;
  format: AnalyticsExportFormat;
  athleteId?: string;
  filters: AnalyticsFilters;
};

export type ParseAnalyticsExportParamsResult =
  | { success: true; data: ParsedAnalyticsExportParams }
  | { success: false; error: string };

export type AnalyticsExportJsonWeekBase = {
  weekStart: string;
  weekEnd: string;
  isCurrentWeek: boolean;
  volumeMeters: number;
  completedSessionsCount: number;
  averagePaceSecondsPerKm: number | null;
};

export type AnalyticsExportJsonWeek =
  | AnalyticsExportJsonWeekBase
  | (AnalyticsExportJsonWeekBase & { averageRpe: number | null });

export type AnalyticsExportJsonSummaryBase = {
  totalVolumeMeters: number;
  totalCompletedSessions: number;
  averagePaceSecondsPerKm: number | null;
};

export type AnalyticsExportJsonSummary =
  | AnalyticsExportJsonSummaryBase
  | (AnalyticsExportJsonSummaryBase & { averageRpe: number | null });

export type AnalyticsExportJsonPayload = {
  exportedAt: string;
  organization: { id: string; timezone: string };
  filters: AnalyticsFilters;
  hasHealthConsent: boolean;
  summary: AnalyticsExportJsonSummary;
  volumeTrend: VolumeTrend;
  weeks: AnalyticsExportJsonWeek[];
  bySessionType: SessionTypeDistributionItem[];
};

const CSV_BASE_HEADER = [
  "weekStart",
  "weekEnd",
  "volumeMeters",
  "volumeKm",
  "completedSessions",
  "averagePaceSecondsPerKm",
] as const;

const CSV_CONSENT_HEADER = [...CSV_BASE_HEADER, "averageRpe"] as const;

function toRawParam(searchParams: URLSearchParams, key: string): string | string[] | undefined {
  const values = searchParams.getAll(key);
  if (values.length === 0) return undefined;
  if (values.length === 1) return values[0];
  return values;
}

function parseSingleNonEmptyParam(
  searchParams: URLSearchParams,
  key: string,
): { status: "absent" } | { status: "valid"; value: string } | { status: "invalid"; error: string } {
  const values = searchParams.getAll(key);
  if (values.length === 0) {
    return { status: "absent" };
  }
  if (values.length > 1) {
    return { status: "invalid", error: `El parámetro '${key}' no puede repetirse.` };
  }
  const trimmed = values[0].trim();
  if (!trimmed) {
    return { status: "invalid", error: `El parámetro '${key}' no puede estar vacío.` };
  }
  return { status: "valid", value: trimmed };
}

export function parseAnalyticsExportParams(
  searchParams: URLSearchParams,
): ParseAnalyticsExportParamsResult {
  const orgIdParam = parseSingleNonEmptyParam(searchParams, "orgId");
  if (orgIdParam.status === "absent") {
    return { success: false, error: "El parámetro 'orgId' es obligatorio." };
  }
  if (orgIdParam.status === "invalid") {
    return { success: false, error: orgIdParam.error };
  }

  const formatParam = parseSingleNonEmptyParam(searchParams, "format");
  let format: AnalyticsExportFormat = "csv";
  if (formatParam.status === "invalid") {
    return { success: false, error: formatParam.error };
  }
  if (formatParam.status === "valid") {
    const parsedFormat = analyticsExportFormatSchema.safeParse(formatParam.value);
    if (!parsedFormat.success) {
      return {
        success: false,
        error: "El parámetro 'format' debe ser 'csv' o 'json'.",
      };
    }
    format = parsedFormat.data;
  }

  const athleteIdParam = parseSingleNonEmptyParam(searchParams, "athleteId");
  if (athleteIdParam.status === "invalid") {
    return { success: false, error: athleteIdParam.error };
  }

  const filterResult = parseStrictAnalyticsFilters({
    weeks: toRawParam(searchParams, "weeks"),
    from: toRawParam(searchParams, "from"),
    to: toRawParam(searchParams, "to"),
    sessionType: toRawParam(searchParams, "sessionType"),
  });
  if (!filterResult.success) {
    return { success: false, error: filterResult.error };
  }

  return {
    success: true,
    data: {
      orgId: orgIdParam.value,
      format,
      ...(athleteIdParam.status === "valid" ? { athleteId: athleteIdParam.value } : {}),
      filters: filterResult.data,
    },
  };
}

export function computeWeekEnd(weekStart: string): string {
  const startDay = parseIsoCalendarDay(weekStart);
  return formatCalendarDay(addCalendarDays(startDay, 6));
}

export function serializeAnalyticsCsv(
  evolution: WeeklyEvolution,
  hasHealthConsent: boolean,
): string {
  const header = hasHealthConsent ? [...CSV_CONSENT_HEADER] : [...CSV_BASE_HEADER];
  const rows: CsvCell[][] = evolution.weeks.map((point) => {
    const baseRow: CsvCell[] = [
      point.weekStart,
      computeWeekEnd(point.weekStart),
      point.volumeMeters,
      Number((point.volumeMeters / 1000).toFixed(2)),
      point.completedSessionsCount,
      point.averagePaceSecondsPerKm,
    ];
    if (hasHealthConsent) {
      baseRow.push(point.averageRpe !== null ? Number(point.averageRpe.toFixed(1)) : null);
    }
    return baseRow;
  });

  return toCsv(header, rows);
}

export function serializeAnalyticsJson(input: {
  exportedAt: Date;
  organization: { id: string; timezone: string };
  filters: AnalyticsFilters;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution;
}): string {
  const { exportedAt, organization, filters, hasHealthConsent, evolution } = input;

  const summary: AnalyticsExportJsonSummary = hasHealthConsent
    ? {
        totalVolumeMeters: evolution.summary.totalVolumeMeters,
        totalCompletedSessions: evolution.summary.totalCompletedSessions,
        averagePaceSecondsPerKm: evolution.summary.averagePaceSecondsPerKm,
        averageRpe: evolution.summary.averageRpe,
      }
    : {
        totalVolumeMeters: evolution.summary.totalVolumeMeters,
        totalCompletedSessions: evolution.summary.totalCompletedSessions,
        averagePaceSecondsPerKm: evolution.summary.averagePaceSecondsPerKm,
      };

  const weeks: AnalyticsExportJsonWeek[] = evolution.weeks.map((point) => {
    const base: AnalyticsExportJsonWeekBase = {
      weekStart: point.weekStart,
      weekEnd: computeWeekEnd(point.weekStart),
      isCurrentWeek: point.isCurrentWeek,
      volumeMeters: point.volumeMeters,
      completedSessionsCount: point.completedSessionsCount,
      averagePaceSecondsPerKm: point.averagePaceSecondsPerKm,
    };
    return hasHealthConsent ? { ...base, averageRpe: point.averageRpe } : base;
  });

  const payload: AnalyticsExportJsonPayload = {
    exportedAt: exportedAt.toISOString(),
    organization: {
      id: organization.id,
      timezone: organization.timezone,
    },
    filters,
    hasHealthConsent,
    summary,
    volumeTrend: evolution.volumeTrend,
    weeks,
    bySessionType: evolution.bySessionType,
  };

  return JSON.stringify(payload, null, 2);
}

export function buildAnalyticsExportHeaders(
  format: AnalyticsExportFormat,
  exportedAt: Date,
): Headers {
  const dateStamp = exportedAt.toISOString().slice(0, 10);
  const contentType =
    format === "json"
      ? "application/json; charset=utf-8"
      : "text/csv; charset=utf-8";

  return new Headers({
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="stridesync-analytics-${dateStamp}.${format}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
}
