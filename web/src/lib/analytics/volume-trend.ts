// Weekly volume of an Athlete in a club and the Volume Alert (#145, CONTEXT.md).
// Pure calculation: it checks no permissions and no membership, the caller does (#143).
// Reads distances only, never RPE.

import type { Prisma } from "@/generated/prisma/client";
import { withClubTimezone } from "@/lib/analytics/club-timezone";
import { isDbId } from "@/lib/permissions/is-db-id";
import { prisma } from "@/lib/prisma";
import { addCalendarDays, clubMidnightToUtc, clubWeekMonday } from "@/lib/time/club-time";

export type VolumeTrend = {
  currentWeekMeters: number;
  previousWeekMeters: number;
  // Not rounded, negative when the volume goes down. null when the week before has 0 m
  deltaPercent: number | null;
  volumeAlertTriggered: boolean;
};

// Mondays at 00:00 in the club, as UTC instants: the week before starts at
// previousStart, the week of the instant goes from currentStart to nextStart (not included)
type ClubWeeks = {
  previousStart: Date;
  currentStart: Date;
  nextStart: Date;
};

function clubWeekBounds(instant: Date, timezone: string): ClubWeeks {
  const monday = clubWeekMonday(instant, timezone);
  // Days are counted on the calendar, not in hours: a week with a clock change
  // lasts 167 or 169 hours
  const mondayAt = (daysFromMonday: number) => clubMidnightToUtc(addCalendarDays(monday, daysFromMonday), timezone);
  return {
    previousStart: mondayAt(-7),
    currentStart: mondayAt(0),
    nextStart: mondayAt(7),
  };
}

// The alert is decided on integers: current > previous * 1.1 is current * 10 > previous * 11,
// so a rise of exactly 10 % never raises it because of floating point
export function isAboveVolumeAlertThreshold(
  currentWeekMeters: number,
  previousWeekMeters: number,
): boolean {
  return previousWeekMeters > 0 && currentWeekMeters * 10 > previousWeekMeters * 11;
}

export function trendFromWeeks(currentWeekMeters: number, previousWeekMeters: number): VolumeTrend {
  if (previousWeekMeters === 0) {
    return { currentWeekMeters, previousWeekMeters, deltaPercent: null, volumeAlertTriggered: false };
  }
  return {
    currentWeekMeters,
    previousWeekMeters,
    deltaPercent: ((currentWeekMeters - previousWeekMeters) / previousWeekMeters) * 100,
    volumeAlertTriggered: isAboveVolumeAlertThreshold(currentWeekMeters, previousWeekMeters),
  };
}

// db: prisma, or the tx of the caller's transaction
export async function calculateVolumeTrend(
  athleteId: string,
  date: Date,
  orgId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<VolumeTrend> {
  const weeks = await withClubTimezone(orgId, date, db, (timezone) => clubWeekBounds(date, timezone));
  // Malformed athleteId would make Postgres fail on uuid syntax; treat as 0 m
  if (!isDbId(athleteId)) {
    return trendFromWeeks(0, 0);
  }

  const metersBetween = async (from: Date, to: Date) => {
    const result = await db.sessionLog.aggregate({
      _sum: { distanceM: true },
      // A log has no club of its own: it is the club of its session.
      // Only completed sessions with a distance count (Weekly Volume, CONTEXT.md).
      // gt 0 also keeps out negative distances: distance_m has no CHECK
      where: {
        athleteId,
        completed: true,
        distanceM: { gt: 0 },
        session: { orgId },
        performedAt: { gte: from, lt: to },
      },
    });
    // SUM of no rows is NULL
    return result._sum.distanceM ?? 0;
  };

  return trendFromWeeks(
    await metersBetween(weeks.currentStart, weeks.nextStart),
    await metersBetween(weeks.previousStart, weeks.currentStart),
  );
}
