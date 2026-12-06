import type { SessionOrigin, SessionType } from "@/generated/prisma/client";
import type { BadgeVariant } from "@/components/ui/Badge";
import { formatClubCalendarDate } from "@/lib/time/club-time";
import type { IncompletionReason } from "@/lib/training/schemas";
import type {
  AthleteSessionStatus,
  ScheduleSessionItem,
} from "@/lib/training/queries";
import {
  formatMetersToKm,
  formatSecondsPerKmToPace,
  formatSecondsToDuration,
} from "@/lib/training/units";

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  rodaje: "Rodaje",
  intervalos: "Intervalos",
  cuestas: "Cuestas",
  tirada_larga: "Tirada larga",
  fartlek: "Fartlek",
};

export const SESSION_TYPE_OPTIONS: ReadonlyArray<{
  value: SessionType;
  label: string;
}> = (Object.entries(SESSION_TYPE_LABELS) as Array<[SessionType, string]>).map(
  ([value, label]) => ({ value, label }),
);

export const SESSION_ORIGIN_LABELS: Record<SessionOrigin, string> = {
  template: "Grupo",
  customized: "Personalizada",
  free: "Libre",
};

export const ATHLETE_STATUS_META: Record<
  AthleteSessionStatus,
  { label: string; variant: BadgeVariant }
> = {
  completed: { label: "Completada", variant: "success" },
  incomplete: { label: "No completada", variant: "warning" },
  pending: { label: "Pendiente", variant: "neutral" },
};

export const INCOMPLETION_REASON_LABELS: Record<IncompletionReason, string> = {
  time_constraints: "Falta de tiempo",
  schedule_conflict: "Conflicto de horario",
  route_unavailable: "Ruta no disponible",
  equipment_issue: "Problema de equipamiento",
  other: "Otro motivo",
};

export const INCOMPLETION_REASON_OPTIONS: ReadonlyArray<{
  value: IncompletionReason;
  label: string;
}> = (
  Object.entries(INCOMPLETION_REASON_LABELS) as Array<[IncompletionReason, string]>
).map(([value, label]) => ({ value, label }));

export function formatDateInClubTimezone(
  instant: Date | string,
  timezone: string,
): string {
  return formatClubCalendarDate(instant, timezone);
}

export interface SessionTargetMetrics {
  targetDistanceM?: number | null;
  targetDurationS?: number | null;
  targetPaceSPerKm?: number | null;
}

export interface SessionDateGroup {
  date: string;
  sessions: ScheduleSessionItem[];
}

export function formatSessionMetrics(session: SessionTargetMetrics): string {
  const parts: string[] = [];

  if (session.targetDistanceM != null) {
    parts.push(`${formatMetersToKm(session.targetDistanceM)} km`);
  }
  if (session.targetPaceSPerKm != null) {
    parts.push(`${formatSecondsPerKmToPace(session.targetPaceSPerKm)} /km`);
  }
  if (session.targetDurationS != null) {
    parts.push(formatSecondsToDuration(session.targetDurationS));
  }

  return parts.length > 0 ? parts.join(" · ") : "Sin objetivos definidos";
}

const SCHEDULE_DATE_FORMATTER = new Intl.DateTimeFormat("es-ES", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatScheduleDateLabel(
  isoDate: string,
  todayDate: string,
): string {
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return isoDate;
  }

  const formatted = SCHEDULE_DATE_FORMATTER.format(
    new Date(Date.UTC(year, month - 1, day)),
  );
  const capitalized = formatted.charAt(0).toUpperCase() + formatted.slice(1);
  return isoDate === todayDate ? `Hoy · ${capitalized}` : capitalized;
}

export function groupSessionsByDate(
  sessions: readonly ScheduleSessionItem[],
): SessionDateGroup[] {

  if (sessions.length === 0) {
    return [];
  }

  const grouped: Record<string, ScheduleSessionItem[]> = {};

  for (const session of sessions) {
    if (!grouped[session.scheduledDate]) {
      grouped[session.scheduledDate] = [];
    }
    grouped[session.scheduledDate].push(session);
  }

  return Object.entries(grouped)
    .map(([date, sessions]) => ({ date, sessions }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
