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

export type AnalyticsDateRangeFilter =
  | { mode: "preset"; weeks: AnalyticsPresetWeeks }
  | { mode: "custom"; from: string; to: string };

export type AnalyticsFilters = AnalyticsDateRangeFilter & {
  sessionType?: SessionType;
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

export function validateCustomDateRange(
  from: string,
  to: string,
): string | null {
  const trimmedFrom = from.trim();
  const trimmedTo = to.trim();
  if (!trimmedFrom || !trimmedTo) {
    return "Debes indicar tanto la fecha de inicio como la de fin.";
  }

  let fromDay: CalendarDay;
  try {
    fromDay = parseIsoCalendarDay(trimmedFrom);
  } catch (error) {
    return error instanceof Error
      ? `Fecha 'Desde' inválida: ${error.message}`
      : "La fecha 'Desde' no es válida.";
  }

  let toDay: CalendarDay;
  try {
    toDay = parseIsoCalendarDay(trimmedTo);
  } catch (error) {
    return error instanceof Error
      ? `Fecha 'Hasta' inválida: ${error.message}`
      : "La fecha 'Hasta' no es válida.";
  }

  if (calendarDayToEpochDays(fromDay) > calendarDayToEpochDays(toDay)) {
    return "La fecha 'Desde' no puede ser posterior a la fecha 'Hasta'.";
  }

  if (countAlignedWeeks(fromDay, toDay) > MAX_ANALYTICS_RANGE_WEEKS) {
    return `El rango personalizado no puede superar las ${MAX_ANALYTICS_RANGE_WEEKS} semanas.`;
  }

  return null;
}

type InspectedParam =
  | { status: "absent" }
  | { status: "invalid"; reason: "duplicate" | "empty" }
  | { status: "present"; value: string };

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

function parsePresetWeeksString(value: string): AnalyticsPresetWeeks | null {
  if (!PRESET_WEEKS_PATTERN.test(value)) {
    return null;
  }
  const parsed = analyticsPresetWeeksSchema.safeParse(Number.parseInt(value, 10));
  return parsed.success ? parsed.data : null;
}

export function parseStrictAnalyticsFilters(
  raw: RawAnalyticsFilterParams = {},
): StrictAnalyticsFilterResult {
  const weeksParam = inspectRawParam(raw.weeks);
  const fromParam = inspectRawParam(raw.from);
  const toParam = inspectRawParam(raw.to);
  const sessionTypeParam = inspectRawParam(raw.sessionType);

  let sessionType: SessionType | undefined;
  if (sessionTypeParam.status === "invalid") {
    return {
      success: false,
      error:
        sessionTypeParam.reason === "duplicate"
          ? "El parámetro 'sessionType' no puede repetirse."
          : "El parámetro 'sessionType' no puede estar vacío.",
    };
  }
  if (sessionTypeParam.status === "present") {
    const parsedType = analyticsSessionTypeSchema.safeParse(
      sessionTypeParam.value,
    );
    if (!parsedType.success) {
      return {
        success: false,
        error: "Tipo de sesión inválido.",
      };
    }
    sessionType = parsedType.data;
  }

  let validatedWeeks: AnalyticsPresetWeeks | undefined;
  if (weeksParam.status === "invalid") {
    return {
      success: false,
      error:
        weeksParam.reason === "duplicate"
          ? "El parámetro 'weeks' no puede repetirse."
          : "El parámetro 'weeks' no puede estar vacío.",
    };
  }
  if (weeksParam.status === "present") {
    const parsedWeeks = parsePresetWeeksString(weeksParam.value);
    if (parsedWeeks === null) {
      return {
        success: false,
        error: "El parámetro 'weeks' debe ser 4, 6 o 12.",
      };
    }
    validatedWeeks = parsedWeeks;
  }

  if (fromParam.status !== "absent" || toParam.status !== "absent") {
    if (fromParam.status === "invalid") {
      return {
        success: false,
        error:
          fromParam.reason === "duplicate"
            ? "El parámetro 'from' no puede repetirse."
            : "El parámetro 'from' no puede estar vacío.",
      };
    }
    if (toParam.status === "invalid") {
      return {
        success: false,
        error:
          toParam.reason === "duplicate"
            ? "El parámetro 'to' no puede repetirse."
            : "El parámetro 'to' no puede estar vacío.",
      };
    }
    if (fromParam.status === "absent" || toParam.status === "absent") {
      return {
        success: false,
        error:
          "Debes indicar tanto 'from' como 'to' para usar un rango personalizado.",
      };
    }

    const customError = validateCustomDateRange(
      fromParam.value,
      toParam.value,
    );
    if (customError !== null) {
      return { success: false, error: customError };
    }

    return {
      success: true,
      data: {
        mode: "custom",
        from: fromParam.value,
        to: toParam.value,
        ...(sessionType !== undefined ? { sessionType } : {}),
      },
    };
  }

  return {
    success: true,
    data: {
      mode: "preset",
      weeks: validatedWeeks ?? DEFAULT_ANALYTICS_WEEKS,
      ...(sessionType !== undefined ? { sessionType } : {}),
    },
  };
}

export function parseDashboardAnalyticsFilters(
  raw: RawAnalyticsFilterParams = {},
): ParsedDashboardAnalyticsFilters {
  let hasInvalidParams = false;

  const sessionTypeParam = inspectRawParam(raw.sessionType);
  let sessionType: SessionType | undefined;
  if (sessionTypeParam.status === "invalid") {
    hasInvalidParams = true;
  } else if (sessionTypeParam.status === "present") {
    const parsedType = analyticsSessionTypeSchema.safeParse(
      sessionTypeParam.value,
    );
    if (parsedType.success) {
      sessionType = parsedType.data;
    } else {
      hasInvalidParams = true;
    }
  }

  const weeksParam = inspectRawParam(raw.weeks);
  let validWeeks: AnalyticsPresetWeeks | null = null;
  if (weeksParam.status === "invalid") {
    hasInvalidParams = true;
  } else if (weeksParam.status === "present") {
    validWeeks = parsePresetWeeksString(weeksParam.value);
    if (validWeeks === null) {
      hasInvalidParams = true;
    }
  }

  const fromParam = inspectRawParam(raw.from);
  const toParam = inspectRawParam(raw.to);

  let dateRange: AnalyticsDateRangeFilter;
  if (fromParam.status !== "absent" || toParam.status !== "absent") {
    if (
      fromParam.status === "present" &&
      toParam.status === "present" &&
      validateCustomDateRange(fromParam.value, toParam.value) === null
    ) {
      dateRange = {
        mode: "custom",
        from: fromParam.value,
        to: toParam.value,
      };
    } else {
      hasInvalidParams = true;
      dateRange = {
        mode: "preset",
        weeks: validWeeks ?? DEFAULT_ANALYTICS_WEEKS,
      };
    }
  } else {
    dateRange = {
      mode: "preset",
      weeks: validWeeks ?? DEFAULT_ANALYTICS_WEEKS,
    };
  }

  return {
    filters: {
      ...dateRange,
      ...(sessionType !== undefined ? { sessionType } : {}),
    },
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
