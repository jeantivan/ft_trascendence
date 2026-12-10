// Dates in the club's time zone (organization.timezone, an IANA name such as
// "Europe/Madrid"). Weekly volume (#145) and scheduled sessions (#133) use the
// club's calendar, not UTC. Only Intl: no date library (Temporal is not in Node 24).

// A day on the calendar. month: 1-12
export type CalendarDay = {
  year: number;
  month: number;
  day: number;
};

// A calendar day in the club, with its weekday: 1 = Monday ... 7 = Sunday (ISO 8601)
export type ClubDate = CalendarDay & {
  weekday: number;
};

// Intl's short English weekday names, as ISO numbers
const WEEKDAY_NUMBERS: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

// The pieces of the club's date at that instant, by type ("year", "hour"...).
// "en-US" so the weekday names match WEEKDAY_NUMBERS on any machine
function clubParts(instant: Date, timezone: string, fields: Intl.DateTimeFormatOptions): Record<string, string> {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...fields });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) {
    parts[part.type] = part.value;
  }
  return parts;
}

// The club's calendar day at that instant
export function clubDateOf(instant: Date, timezone: string): ClubDate {
  const parts = clubParts(instant, timezone, { year: "numeric", month: "numeric", day: "numeric", weekday: "short" });
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: WEEKDAY_NUMBERS[parts.weekday],
  };
}

// The club's wall clock at that instant, written as if it were UTC (milliseconds).
// Minus the instant itself, it gives the zone's offset at that moment.
// hourCycle "h23": midnight is "00", not "24"
function clubWallClockAsUtc(instant: Date, timezone: string): number {
  const parts = clubParts(instant, timezone, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  });
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
}

// The zone's offset at that instant (milliseconds): +2 h in Madrid in summer, -5 h in New York in winter
function clubOffsetAt(instant: number, timezone: string): number {
  return clubWallClockAsUtc(new Date(instant), timezone) - instant;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// The UTC instant when the club's wall clock shows that time, given as if it were
// UTC (milliseconds): the inverse of clubWallClockAsUtc. Shared by the two below.
// One day before and one day after are on each side of a clock change that night,
// east or west of UTC (assumes at most one change in those two days). Same rule everywhere (#327):
// - the offset after is right for any time after the change, and a time that happens
//   twice (02:30 on the autumn night in Madrid) takes the second
// - the offset before is right for any time before the change, and a time that does
//   not exist (02:30 on the spring night in Madrid) moves forward as far as the clock jumps
function clubWallClockToUtc(wallClockAsUtc: number, timezone: string): Date {
  const offsetBefore = clubOffsetAt(wallClockAsUtc - DAY_MS, timezone);
  const offsetAfter = clubOffsetAt(wallClockAsUtc + DAY_MS, timezone);
  const withOffsetAfter = new Date(wallClockAsUtc - offsetAfter);
  // Read back on the club's clock: the same time means the offset after is right
  if (clubWallClockAsUtc(withOffsetAfter, timezone) === wallClockAsUtc) {
    return withOffsetAfter;
  }
  return new Date(wallClockAsUtc - offsetBefore);
}

// The UTC instant of 00:00 in the club on that calendar day.
// In zones where some day has no 00:00 (the clock jumps from 23:59 to 01:00, e.g.
// America/Santiago) it gives 01:00, by the rule above: not the case of Europe/Madrid
export function clubMidnightToUtc(date: CalendarDay, timezone: string): Date {
  // 00:00 of that day as if the club were in UTC. Date.UTC counts months from 0
  return clubWallClockToUtc(Date.UTC(date.year, date.month - 1, date.day), timezone);
}

// The UTC instant of that wall-clock time in the club.
// dateTime: "YYYY-MM-DDTHH:MM", as createEventSchema leaves it
export function clubDateTimeToUtc(dateTime: string, timezone: string): Date {
  // That time as if the club were in UTC. The "Z" makes Date.parse read it as UTC,
  // like timegm; without it, it would use the server's zone, like mktime
  return clubWallClockToUtc(Date.parse(`${dateTime}Z`), timezone);
}

// The club's wall-clock time at that instant, as "YYYY-MM-DDTHH:MM" for the edit form.
// The mirror of clubDateTimeToUtc: there a "Z" is added and read as UTC; here the wall
// clock written as UTC is printed and cut before the seconds (the form has no seconds)
export function clubDateTimeOf(instant: Date, timezone: string): string {
  return new Date(clubWallClockAsUtc(instant, timezone)).toISOString().slice(0, 16);
}

// The calendar day that many days after (or before, if negative) that day.
// Calendar days, not 24 h: a day with a clock change lasts 23 or 25 hours.
// Date.UTC moves day 0 or day 32 to the right month, like mktime with tm_mday
export function addCalendarDays(date: CalendarDay, days: number): CalendarDay {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

// Formats a CalendarDay as an ISO 8601 calendar date ("YYYY-MM-DD")
export function formatCalendarDay(day: CalendarDay): string {
  const year = String(day.year).padStart(4, "0");
  const month = String(day.month).padStart(2, "0");
  const d = String(day.day).padStart(2, "0");
  return `${year}-${month}-${d}`;
}

// Formats an instant (Date or ISO string) as YYYY-MM-DD in the club's timezone.
export function formatClubCalendarDate(instant: Date | string, timezone: string): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  return formatCalendarDay(clubDateOf(date, timezone));
}

// The Monday CalendarDay that starts the club's natural week containing instant
export function clubWeekMonday(instant: Date, timezone: string): CalendarDay {
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError("Invalid date");
  }
  const today = clubDateOf(instant, timezone);
  return addCalendarDays(today, 1 - today.weekday);
}

// One natural club week [start, end) from Monday 00:00 to the next Monday 00:00
export type ClubWeekWindow = {
  // ISO calendar date (YYYY-MM-DD) of the Monday starting this club week
  weekStart: string;
  // Inclusive UTC instant of Monday 00:00 in the club's timezone
  start: Date;
  // Exclusive UTC instant of the following Monday 00:00 in the club's timezone
  end: Date;
};

function assertPositiveWeekCount(weekCount: number): void {
  if (!Number.isInteger(weekCount) || weekCount < 1) {
    throw new TypeError("weekCount must be a positive integer");
  }
}

// weekCount consecutive natural club weeks ending with instant's week, ordered oldest to newest
export function clubWeekWindows(
  instant: Date,
  timezone: string,
  weekCount: number,
): ClubWeekWindow[] {
  assertPositiveWeekCount(weekCount);
  const currentMonday = clubWeekMonday(instant, timezone);
  const mondayDays: CalendarDay[] = [];
  for (let i = 0; i <= weekCount; i++) {
    mondayDays.push(addCalendarDays(currentMonday, (i - (weekCount - 1)) * 7));
  }
  const boundaries = mondayDays.map((day) => clubMidnightToUtc(day, timezone));

  const windows: ClubWeekWindow[] = [];
  for (let i = 0; i < weekCount; i++) {
    windows.push({
      weekStart: formatCalendarDay(mondayDays[i]),
      start: boundaries[i],
      end: boundaries[i + 1],
    });
  }
  return windows;
}

// UTC [start, end) bounds for weekCount natural club weeks ending with instant's week
export function clubWeeksWindow(
  instant: Date,
  timezone: string,
  weekCount: number,
): { start: Date; end: Date } {
  assertPositiveWeekCount(weekCount);
  const monday = clubWeekMonday(instant, timezone);
  return {
    start: clubMidnightToUtc(addCalendarDays(monday, -(weekCount - 1) * 7), timezone),
    end: clubMidnightToUtc(addCalendarDays(monday, 7), timezone),
  };
}
