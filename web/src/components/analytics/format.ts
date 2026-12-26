import type { AnalyticsFilters } from "@/lib/analytics/filters";
import { addCalendarDays, type CalendarDay } from "@/lib/time/club-time";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import type { RpeValue } from "@/lib/training/rpe";
import { formatSecondsPerKmToPace, MAX_PACE_SECONDS } from "@/lib/training/units";

const ES_NUMBER_FORMAT_OPTIONS: Intl.NumberFormatOptions = {
  maximumFractionDigits: 1,
};

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function formatOneDecimalEs(value: number): string {
  return value.toLocaleString("es-ES", ES_NUMBER_FORMAT_OPTIONS);
}

function parseCalendarDay(isoDate: string): CalendarDay {
  const [year, month, day] = isoDate.split("-").map(Number);
  return { year, month, day };
}

function formatCalendarDayShort(day: CalendarDay): string {
  return SHORT_DATE_FORMAT.format(new Date(Date.UTC(day.year, day.month - 1, day.day)));
}

function calendarDayMonday(day: CalendarDay): CalendarDay {
  const utcDay = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  const daysFromMonday = utcDay === 0 ? 6 : utcDay - 1;
  return addCalendarDays(day, -daysFromMonday);
}

function formatAlignedCustomWeekRange(from: string, to: string): string {
  const startMonday = calendarDayMonday(parseCalendarDay(from));
  const endSunday = addCalendarDays(calendarDayMonday(parseCalendarDay(to)), 6);
  return `${formatCalendarDayShort(startMonday)} – ${formatCalendarDayShort(endSunday)}`;
}

/**
 * Formats distance in meters as kilometers in es-ES without throwing on 0.
 */
export function formatVolumeKmNumber(meters: number): string {
  return formatOneDecimalEs(Math.max(0, meters) / 1000);
}

/**
 * Formats distance in meters as "<km> km" in es-ES.
 */
export function formatVolumeKm(meters: number): string {
  return `${formatVolumeKmNumber(meters)} km`;
}

/**
 * Formats a weekly volume delta percentage; when a Volume Alert (>10%) triggered
 * between 10% and 11%, rounds up to 1 decimal so it never displays "+10%".
 */
export function formatDeltaPercent(
  deltaPercent: number | null,
  volumeAlertTriggered?: boolean,
): string {
  if (deltaPercent === null) return "—";
  if (deltaPercent === 0) return "0%";

  if (volumeAlertTriggered && deltaPercent > 10 && deltaPercent < 11) {
    const roundedUp = Math.ceil(deltaPercent * 10) / 10;
    return `+${formatOneDecimalEs(roundedUp)}%`;
  }

  const formattedAbs = formatOneDecimalEs(Math.abs(deltaPercent));
  if (formattedAbs === "0") return "0%";

  const sign = deltaPercent > 0 ? "+" : "-";
  return `${sign}${formattedAbs}%`;
}

/**
 * Formats weekly session frequency in es-ES with at most 1 decimal digit.
 */
export function formatWeeklyFrequency(weeklyFrequency: number): string {
  return formatOneDecimalEs(Math.max(0, weeklyFrequency));
}

/**
 * Formats average RPE in es-ES with at most 1 decimal digit.
 */
export function formatAverageRpe(averageRpe: number): string {
  return formatOneDecimalEs(averageRpe);
}

/**
 * Clamps and rounds an average RPE into the discrete 1..10 RpeValue scale.
 */
export function toRpeBadgeValue(averageRpe: number): RpeValue {
  return Math.min(10, Math.max(1, Math.round(averageRpe))) as RpeValue;
}

/**
 * Formats a YYYY-MM-DD week start date in UTC as a short es-ES label (e.g. "2 nov").
 */
export function formatWeekShortLabel(weekStart: string): string {
  return formatCalendarDayShort(parseCalendarDay(weekStart));
}

/**
 * Formats a Monday-to-Sunday week range from a YYYY-MM-DD start date (e.g. "2 nov – 8 nov").
 */
export function formatWeekRangeLabel(weekStart: string): string {
  const start = parseCalendarDay(weekStart);
  const end = addCalendarDays(start, 6);
  return `${formatCalendarDayShort(start)} – ${formatCalendarDayShort(end)}`;
}

/**
 * Formats an average pace in seconds/km as "m:ss /km" or "—" when unavailable.
 */
export function formatPaceOrDash(secondsPerKm: number | null): string {
  if (secondsPerKm === null) return "—";
  const rounded = Math.round(secondsPerKm);
  if (!Number.isFinite(rounded) || rounded < 1 || rounded > MAX_PACE_SECONDS) {
    return "—";
  }
  return `${formatSecondsPerKmToPace(rounded)} /km`;
}

/**
 * Formats a pace Y-axis tick safely for Recharts auto-generated ticks.
 */
export function formatPaceAxisTick(secondsPerKm: number): string {
  const rounded = Math.round(secondsPerKm);
  if (!Number.isFinite(rounded) || rounded < 1 || rounded > MAX_PACE_SECONDS) {
    return "";
  }
  return `${formatSecondsPerKmToPace(rounded)} /km`;
}

/**
 * Formats the active analytics date range filter as a concise subtitle label.
 */
export function formatAnalyticsPeriodLabel(filters: AnalyticsFilters): string {
  if (filters.mode === "custom") {
    return formatAlignedCustomWeekRange(filters.from, filters.to);
  }
  return `Últimas ${filters.weeks} semanas`;
}

/**
 * Formats the WeeklyVolumeChart heading dynamically while preserving the 6-week default.
 */
export function formatVolumeChartHeading(
  weeksCount: number,
  filters?: AnalyticsFilters,
): string {
  if (filters?.mode === "custom") {
    return `Evolución de volumen (${formatAlignedCustomWeekRange(filters.from, filters.to)})`;
  }
  const count = filters?.weeks ?? weeksCount;
  return `Evolución de volumen (${count} ${count === 1 ? "semana" : "semanas"})`;
}

/**
 * Viewer role for analytics copy variations inside `/dashboard`.
 */
export type AnalyticsViewerRole = "athlete" | "manager";

/**
 * Returns true if any week in the evolution has completed sessions, volume, or RPE.
 */
export function hasEvolutionActivity(evolution: WeeklyEvolution): boolean {
  return evolution.weeks.some(
    (w) => w.completedSessionsCount > 0 || w.volumeMeters > 0 || w.averageRpe !== null,
  );
}
