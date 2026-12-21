import { z } from "zod";
import { SessionType } from "@/generated/prisma/enums";
import { firstSearchParam } from "@/lib/search-params";
import { addCalendarDays, type CalendarDay } from "@/lib/time/club-time";
import { parseIsoCalendarDay } from "@/lib/training/units";

export const ANALYTICS_PRESET_WEEKS = [4, 6, 12] as const;
export type AnalyticsPresetWeeks = (typeof ANALYTICS_PRESET_WEEKS)[number];
export const DEFAULT_ANALYTICS_WEEKS: AnalyticsPresetWeeks = 6;
export const MAX_ANALYTICS_RANGE_WEEKS = 52;

export const analyticsPresetWeeksSchema = z.union([
  z.literal(4),
  z.literal(6),
  z.literal(12),
]);

export const analyticsSessionTypeSchema = z.enum(SessionType);

export const ANALYTICS_EXPORT_FORMATS = ["csv", "json"] as const;
export type AnalyticsExportFormat = (typeof ANALYTICS_EXPORT_FORMATS)[number];
export const analyticsExportFormatSchema = z.enum(ANALYTICS_EXPORT_FORMATS);

export type AnalyticsDateRangeFilter =
  | { mode: "preset"; weeks: AnalyticsPresetWeeks }
  | { mode: "custom"; from: string; to: string };

export type AnalyticsFilters = AnalyticsDateRangeFilter & {
  sessionType?: SessionType;
};

export type AnalyticsDashboardTarget = {
  orgId: string;
  athleteId?: string;
  filters: AnalyticsFilters;
};

export type CustomDateRangeField = "from" | "to";

export type CustomDateRangeValidationError = {
  field: CustomDateRangeField;
  message: string;
};

export type RawAnalyticsFilterParams = {
  weeks?: string | string[];
  from?: string | string[];
  to?: string | string[];
  sessionType?: string | string[];
};

export type ParsedDashboardAnalyticsFilters = {
  filters: AnalyticsFilters;
  hasInvalidParams: boolean;
  invalidParamsMessage: string | null;
};

export type StrictAnalyticsFilterResult =
  | { success: true; data: AnalyticsFilters }
  | { success: false; error: string };

const MS_PER_DAY = 86_400_000;
const PRESET_WEEKS_PATTERN = /^(4|6|12)$/;

export const INVALID_DASHBOARD_FILTERS_MESSAGE =
  "Algunos filtros de la URL no eran válidos y se han restablecido a valores seguros.";

export function calendarDayToEpochDays(day: CalendarDay): number {
  return Math.floor(Date.UTC(day.year, day.month - 1, day.day) / MS_PER_DAY);
}

export function mondayOfCalendarDay(day: CalendarDay): CalendarDay {
  const utcDay = new Date(
    Date.UTC(day.year, day.month - 1, day.day),
  ).getUTCDay();
  const offsetFromMonday = (utcDay + 6) % 7;
  return addCalendarDays(day, -offsetFromMonday);
}

export function countAlignedWeeks(
  fromDay: CalendarDay,
  toDay: CalendarDay,
): number {
  const fromMondayDays = calendarDayToEpochDays(mondayOfCalendarDay(fromDay));
  const toMondayDays = calendarDayToEpochDays(mondayOfCalendarDay(toDay));
  return (toMondayDays - fromMondayDays) / 7 + 1;
}

export function validateCustomDateRangeDetailed(
  from: string,
  to: string,
): CustomDateRangeValidationError | null {
  const trimmedFrom = from.trim();
  const trimmedTo = to.trim();
  if (!trimmedFrom || !trimmedTo) {
    return {
      field: !trimmedFrom ? "from" : "to",
      message: "Debes indicar tanto la fecha de inicio como la de fin.",
    };
  }

  let fromDay: CalendarDay;
  try {
    fromDay = parseIsoCalendarDay(trimmedFrom);
  } catch (error) {
    return {
      field: "from",
      message:
        error instanceof Error
          ? `Fecha 'Desde' inválida: ${error.message}`
          : "La fecha 'Desde' no es válida.",
    };
  }

  let toDay: CalendarDay;
  try {
    toDay = parseIsoCalendarDay(trimmedTo);
  } catch (error) {
    return {
      field: "to",
      message:
        error instanceof Error
          ? `Fecha 'Hasta' inválida: ${error.message}`
          : "La fecha 'Hasta' no es válida.",
    };
  }

  if (calendarDayToEpochDays(fromDay) > calendarDayToEpochDays(toDay)) {
    return {
      field: "from",
      message: "La fecha 'Desde' no puede ser posterior a la fecha 'Hasta'.",
    };
  }

  if (countAlignedWeeks(fromDay, toDay) > MAX_ANALYTICS_RANGE_WEEKS) {
    return {
      field: "from",
      message: `El rango personalizado no puede superar las ${MAX_ANALYTICS_RANGE_WEEKS} semanas.`,
    };
  }

  return null;
}

export function validateCustomDateRange(
  from: string,
  to: string,
): string | null {
  return validateCustomDateRangeDetailed(from, to)?.message ?? null;
}

type InspectedParam =
  | { status: "absent" }
  | { status: "invalid"; reason: "duplicate" | "empty" }
  | { status: "present"; value: string };

type ParsedParamResult<T> =
  | { status: "absent" }
  | { status: "valid"; value: T }
  | { status: "invalid"; error: string };

function inspectRawParam(
  rawValue: string | string[] | undefined,
): InspectedParam {
  if (rawValue === undefined) {
    return { status: "absent" };
  }
  if (Array.isArray(rawValue) && rawValue.length > 1) {
    return { status: "invalid", reason: "duplicate" };
  }
  const normalized = firstSearchParam(rawValue);
  if (normalized === undefined) {
    return { status: "invalid", reason: "empty" };
  }
  return { status: "present", value: normalized };
}

function formatInvalidParamError(
  name: string,
  reason: "duplicate" | "empty",
): string {
  return reason === "duplicate"
    ? `El parámetro '${name}' no puede repetirse.`
    : `El parámetro '${name}' no puede estar vacío.`;
}

function parsePresetWeeksString(value: string): AnalyticsPresetWeeks | null {
  if (!PRESET_WEEKS_PATTERN.test(value)) {
    return null;
  }
  const parsed = analyticsPresetWeeksSchema.safeParse(Number.parseInt(value, 10));
  return parsed.success ? parsed.data : null;
}

function parseSessionTypeParam(
  rawValue: string | string[] | undefined,
): ParsedParamResult<SessionType> {
  const inspected = inspectRawParam(rawValue);
  if (inspected.status === "absent") {
    return { status: "absent" };
  }
  if (inspected.status === "invalid") {
    return {
      status: "invalid",
      error: formatInvalidParamError("sessionType", inspected.reason),
    };
  }
  const parsed = analyticsSessionTypeSchema.safeParse(inspected.value);
  if (!parsed.success) {
    return { status: "invalid", error: "Tipo de sesión inválido." };
  }
  return { status: "valid", value: parsed.data };
}

function parseWeeksParam(
  rawValue: string | string[] | undefined,
): ParsedParamResult<AnalyticsPresetWeeks> {
  const inspected = inspectRawParam(rawValue);
  if (inspected.status === "absent") {
    return { status: "absent" };
  }
  if (inspected.status === "invalid") {
    return {
      status: "invalid",
      error: formatInvalidParamError("weeks", inspected.reason),
    };
  }
  const parsed = parsePresetWeeksString(inspected.value);
  if (parsed === null) {
    return {
      status: "invalid",
      error: "El parámetro 'weeks' debe ser 4, 6 o 12.",
    };
  }
  return { status: "valid", value: parsed };
}

function parseCustomRangeParams(
  rawFrom: string | string[] | undefined,
  rawTo: string | string[] | undefined,
): ParsedParamResult<{ mode: "custom"; from: string; to: string }> {
  const fromParam = inspectRawParam(rawFrom);
  const toParam = inspectRawParam(rawTo);

  if (fromParam.status === "absent" && toParam.status === "absent") {
    return { status: "absent" };
  }
  if (fromParam.status === "invalid") {
    return {
      status: "invalid",
      error: formatInvalidParamError("from", fromParam.reason),
    };
  }
  if (toParam.status === "invalid") {
    return {
      status: "invalid",
      error: formatInvalidParamError("to", toParam.reason),
    };
  }
  if (fromParam.status === "absent" || toParam.status === "absent") {
    return {
      status: "invalid",
      error:
        "Debes indicar tanto 'from' como 'to' para usar un rango personalizado.",
    };
  }

  const customError = validateCustomDateRange(fromParam.value, toParam.value);
  if (customError !== null) {
    return { status: "invalid", error: customError };
  }

  return {
    status: "valid",
    value: { mode: "custom", from: fromParam.value, to: toParam.value },
  };
}

export function extractAnalyticsDateRange(
  filters: AnalyticsFilters,
): AnalyticsDateRangeFilter {
  return filters.mode === "custom"
    ? { mode: "custom", from: filters.from, to: filters.to }
    : { mode: "preset", weeks: filters.weeks };
}

export function withAnalyticsSessionType(
  filters: AnalyticsFilters,
  sessionType: SessionType | undefined,
): AnalyticsFilters {
  const range = extractAnalyticsDateRange(filters);
  return sessionType !== undefined ? { ...range, sessionType } : range;
}

export function parseStrictAnalyticsFilters(
  raw: RawAnalyticsFilterParams = {},
): StrictAnalyticsFilterResult {
  const sessionTypeResult = parseSessionTypeParam(raw.sessionType);
  if (sessionTypeResult.status === "invalid") {
    return { success: false, error: sessionTypeResult.error };
  }

  const weeksResult = parseWeeksParam(raw.weeks);
  if (weeksResult.status === "invalid") {
    return { success: false, error: weeksResult.error };
  }

  const customResult = parseCustomRangeParams(raw.from, raw.to);
  if (customResult.status === "invalid") {
    return { success: false, error: customResult.error };
  }

  const dateRange: AnalyticsDateRangeFilter =
    customResult.status === "valid"
      ? customResult.value
      : {
          mode: "preset",
          weeks:
            weeksResult.status === "valid"
              ? weeksResult.value
              : DEFAULT_ANALYTICS_WEEKS,
        };

  return {
    success: true,
    data: withAnalyticsSessionType(
      dateRange,
      sessionTypeResult.status === "valid"
        ? sessionTypeResult.value
        : undefined,
    ),
  };
}

export function parseDashboardAnalyticsFilters(
  raw: RawAnalyticsFilterParams = {},
): ParsedDashboardAnalyticsFilters {
  const sessionTypeResult = parseSessionTypeParam(raw.sessionType);
  const weeksResult = parseWeeksParam(raw.weeks);
  const customResult = parseCustomRangeParams(raw.from, raw.to);

  const hasInvalidParams =
    sessionTypeResult.status === "invalid" ||
    weeksResult.status === "invalid" ||
    customResult.status === "invalid";

  const dateRange: AnalyticsDateRangeFilter =
    customResult.status === "valid"
      ? customResult.value
      : {
          mode: "preset",
          weeks:
            weeksResult.status === "valid"
              ? weeksResult.value
              : DEFAULT_ANALYTICS_WEEKS,
        };

  return {
    filters: withAnalyticsSessionType(
      dateRange,
      sessionTypeResult.status === "valid"
        ? sessionTypeResult.value
        : undefined,
    ),
    hasInvalidParams,
    invalidParamsMessage: hasInvalidParams
      ? INVALID_DASHBOARD_FILTERS_MESSAGE
      : null,
  };
}

export function getDefaultAnalyticsFilters(): AnalyticsFilters {
  return { mode: "preset", weeks: DEFAULT_ANALYTICS_WEEKS };
}

export function hasActiveAnalyticsFilters(filters: AnalyticsFilters): boolean {
  return (
    filters.mode === "custom" ||
    filters.weeks !== DEFAULT_ANALYTICS_WEEKS ||
    filters.sessionType !== undefined
  );
}

export function buildDashboardHref(options: {
  orgId?: string;
  athleteId?: string;
  filters?: AnalyticsFilters;
}): string {
  const params: Array<[string, string]> = [];

  if (options.orgId !== undefined) {
    params.push(["orgId", options.orgId]);
  }
  if (options.athleteId !== undefined) {
    params.push(["athleteId", options.athleteId]);
  }
  if (options.filters?.mode === "custom") {
    params.push(["from", options.filters.from]);
    params.push(["to", options.filters.to]);
  } else if (
    options.filters?.mode === "preset" &&
    options.filters.weeks !== DEFAULT_ANALYTICS_WEEKS
  ) {
    params.push(["weeks", String(options.filters.weeks)]);
  }
  if (options.filters?.sessionType !== undefined) {
    params.push(["sessionType", options.filters.sessionType]);
  }

  if (params.length === 0) {
    return "/dashboard";
  }

  const query = params
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");

  return `/dashboard?${query}`;
}

export function buildAnalyticsExportHref(options: {
  orgId: string;
  format: AnalyticsExportFormat;
  athleteId?: string;
  filters?: AnalyticsFilters;
}): string {
  const params: Array<[string, string]> = [
    ["orgId", options.orgId],
    ["format", options.format],
  ];

  if (options.athleteId !== undefined) {
    params.push(["athleteId", options.athleteId]);
  }
  if (options.filters?.mode === "custom") {
    params.push(["from", options.filters.from]);
    params.push(["to", options.filters.to]);
  } else if (options.filters?.mode === "preset") {
    params.push(["weeks", String(options.filters.weeks)]);
  }
  if (options.filters?.sessionType !== undefined) {
    params.push(["sessionType", options.filters.sessionType]);
  }

  const query = params
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");

  return `/api/analytics/export?${query}`;
}
