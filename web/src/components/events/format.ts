import type { SessionType } from "@/generated/prisma/client";
import { SESSION_TYPE_LABELS } from "@/components/training/format";

// How /events writes times and dates (#349), always on the club's clock, so they match what
// the Manager typed. Written on the server: the browser's Intl could write them differently

// The pieces of the instant on the club's clock, by type ("weekday", "hour"...). Intl writes
// "dom, 13 dic, 09:30": the pieces are joined as agreed by each function. The "literal"
// pieces (", ", ":") overwrite each other and are not used
function clubParts(instant: Date, timezone: string): Record<string, string> {
  const format = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) {
    parts[part.type] = part.value;
  }
  return parts;
}

// "1 apuntado", "3 apuntados", in the card and in the Event's page (#350): only how many, never
// who (#2). No capacity: Events have none
export function attendeesLabel(count: number): string {
  if (count === 1) {
    return "1 apuntado";
  }
  return `${count} apuntados`;
}

// A nick in the Event's page (#350). "" is an account without a nick yet: the same text as in /admin
export function nickLabel(nick: string): string {
  return nick === "" ? "Sin nick" : nick;
}

// An Event's start: "sáb 13 dic · 09:30"
export function formatEventTime(instant: Date, timezone: string): string {
  const parts = clubParts(instant, timezone);
  return `${parts.weekday} ${parts.day} ${parts.month} · ${parts.hour}:${parts.minute}`;
}

// A Template Session in the form's selector: "mié 9 dic · Rodaje · Grupo Norte". Without the
// hour: a Session is a day, it starts at the club's midnight
export function formatTemplateSessionLabel(
  session: { scheduledAt: Date; sessionType: SessionType; groupName: string | null },
  timezone: string,
): string {
  const parts = clubParts(session.scheduledAt, timezone);
  const label = `${parts.weekday} ${parts.day} ${parts.month} · ${SESSION_TYPE_LABELS[session.sessionType]}`;
  // A deleted Group leaves its Sessions with logs or an Event without a group (#310)
  if (session.groupName === null) {
    return label;
  }
  return `${label} · ${session.groupName}`;
}
