// 6-week weekly analytics evolution of an Athlete inside a club (#363, #328).
// Pure domain calculation and DB query: no role checks, no HTTP, no AuditLog
// (authorization and AuditLog live in #364).

import type { Prisma } from "@/generated/prisma/client";
import { trendFromWeeks, type VolumeTrend } from "@/lib/analytics/volume-trend";
import { prisma } from "@/lib/prisma";
import {
  addCalendarDays,
  type CalendarDay,
  clubMidnightToUtc,
  clubWeekMonday,
} from "@/lib/time/club-time";

export const WEEKLY_EVOLUTION_WEEKS = 6;

export type WeeklyWindow = {
  // ISO calendar date (YYYY-MM-DD) of the Monday starting this club week
  weekStart: string;
  // Inclusive UTC instant of Monday 00:00 in organization.timezone
  start: Date;
  // Exclusive UTC instant of the following Monday 00:00 in organization.timezone
  end: Date;
};

export type WeeklyEvolutionLogInput = {
  performedAt: Date;
  completed: boolean;
  distanceM: number | null;
  rpe?: number | null;
};

export type ComputeWeeklyEvolutionInput = {
  logs: readonly WeeklyEvolutionLogInput[];
  referenceDate: Date;
  timezone: string;
  includeRpe: boolean;
};

export type GetAthleteWeeklyEvolutionInput = {
  athleteId: string;
  orgId: string;
  referenceDate?: Date;
  includeRpe: boolean;
  db?: Prisma.TransactionClient;
};

export type WeeklyEvolutionPoint = {
  // ISO calendar date (YYYY-MM-DD) of the Monday starting this club week
  weekStart: string;
  // Sum of positive distanceM across completed logs in this club week
  volumeMeters: number;
  // Number of completed logs in this club week
  completedSessionsCount: number;
  // Mean of non-null rpe in this club week when includeRpe is true; null otherwise
  averageRpe: number | null;
};

export type WeeklyEvolution = {
  // Exactly 6 consecutive club weeks, ordered oldest to newest
  weeks: WeeklyEvolutionPoint[];
  // Summary of the current week (same metrics as weeks[5])
  currentWeek: WeeklyEvolutionPoint;
  // Mean completed sessions per week across the 6 weeks (not rounded)
  weeklyFrequency: number;
  // Volume trend comparing current week (weeks[5]) to previous week (weeks[4])
  volumeTrend: VolumeTrend;
};

function formatCalendarDay(day: CalendarDay): string {
  const year = String(day.year).padStart(4, "0");
  const month = String(day.month).padStart(2, "0");
  const d = String(day.day).padStart(2, "0");
  return `${year}-${month}-${d}`;
}

export function buildSixWeekWindows(referenceDate: Date, timezone: string): WeeklyWindow[] {
  const currentMonday = clubWeekMonday(referenceDate, timezone);
  const mondayDays: CalendarDay[] = [];
  for (let i = 0; i <= WEEKLY_EVOLUTION_WEEKS; i++) {
    mondayDays.push(addCalendarDays(currentMonday, (i - (WEEKLY_EVOLUTION_WEEKS - 1)) * 7));
  }
  const boundaries = mondayDays.map((day) => clubMidnightToUtc(day, timezone));

  const windows: WeeklyWindow[] = [];
  for (let i = 0; i < WEEKLY_EVOLUTION_WEEKS; i++) {
    windows.push({
      weekStart: formatCalendarDay(mondayDays[i]),
      start: boundaries[i],
      end: boundaries[i + 1],
    });
  }
  return windows;
}

type WeekAccumulator = {
  weekStart: string;
  startMs: number;
  endMs: number;
  volumeMeters: number;
  completedSessionsCount: number;
  rpeSum: number;
  rpeCount: number;
};

function aggregateIntoWindows(
  windows: readonly WeeklyWindow[],
  logs: readonly WeeklyEvolutionLogInput[],
  includeRpe: boolean,
): WeeklyEvolution {
  const buckets: WeekAccumulator[] = windows.map((window) => ({
    weekStart: window.weekStart,
    startMs: window.start.getTime(),
    endMs: window.end.getTime(),
    volumeMeters: 0,
    completedSessionsCount: 0,
    rpeSum: 0,
    rpeCount: 0,
  }));

  for (const log of logs) {
    const performedMs = log.performedAt.getTime();
    const bucket = buckets.find((candidate) => performedMs >= candidate.startMs && performedMs < candidate.endMs);
    if (!bucket) {
      continue;
    }

    if (log.completed) {
      bucket.completedSessionsCount += 1;
      if (log.distanceM !== null && log.distanceM > 0) {
        bucket.volumeMeters += log.distanceM;
      }
    }

    if (includeRpe && log.rpe !== undefined && log.rpe !== null) {
      bucket.rpeSum += log.rpe;
      bucket.rpeCount += 1;
    }
  }

  let totalCompletedSessions = 0;
  const weeks: WeeklyEvolutionPoint[] = buckets.map((bucket) => {
    totalCompletedSessions += bucket.completedSessionsCount;
    return {
      weekStart: bucket.weekStart,
      volumeMeters: bucket.volumeMeters,
      completedSessionsCount: bucket.completedSessionsCount,
      averageRpe: includeRpe && bucket.rpeCount > 0 ? bucket.rpeSum / bucket.rpeCount : null,
    };
  });

  const currentWeek = { ...weeks[WEEKLY_EVOLUTION_WEEKS - 1] };
  const previousWeek = weeks[WEEKLY_EVOLUTION_WEEKS - 2];

  return {
    weeks,
    currentWeek,
    weeklyFrequency: totalCompletedSessions / WEEKLY_EVOLUTION_WEEKS,
    volumeTrend: trendFromWeeks(currentWeek.volumeMeters, previousWeek.volumeMeters),
  };
}

export function computeWeeklyEvolution(input: ComputeWeeklyEvolutionInput): WeeklyEvolution {
  const windows = buildSixWeekWindows(input.referenceDate, input.timezone);
  return aggregateIntoWindows(windows, input.logs, input.includeRpe);
}

/**
 * Queries and aggregates an Athlete's 6-week evolution within a club (#363).
 * Pure domain query: callers must enforce permissions, club membership,
 * health consent (includeRpe), and AuditLog (#364).
 */
export async function getAthleteWeeklyEvolution(
  input: GetAthleteWeeklyEvolutionInput,
): Promise<WeeklyEvolution> {
  const referenceDate = input.referenceDate ?? new Date();
  const db = input.db ?? prisma;

  // Checked first so an invalid date is never misreported as an invalid club timezone
  if (Number.isNaN(referenceDate.getTime())) {
    throw new TypeError("Invalid date");
  }

  const organization = await db.organization.findUnique({
    where: { id: input.orgId },
    select: { timezone: true },
  });
  if (!organization) {
    throw new Error(`Organization ${input.orgId} not found`);
  }

  let windows: WeeklyWindow[];
  try {
    windows = buildSixWeekWindows(referenceDate, organization.timezone);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new Error(`Organization ${input.orgId} has an invalid timezone`, { cause: error });
    }
    throw error;
  }

  const windowStart = windows[0].start;
  const windowEnd = windows[WEEKLY_EVOLUTION_WEEKS - 1].end;
  const baseWhere = {
    athleteId: input.athleteId,
    session: { orgId: input.orgId },
    performedAt: { gte: windowStart, lt: windowEnd },
  };

  // Data minimization (#363, CODING_STANDARDS.md): when includeRpe is false,
  // never select rpe from session_logs and filter to completed logs only.
  const logs: WeeklyEvolutionLogInput[] = input.includeRpe
    ? await db.sessionLog.findMany({
        where: baseWhere,
        select: {
          performedAt: true,
          completed: true,
          distanceM: true,
          rpe: true,
        },
      })
    : await db.sessionLog.findMany({
        where: { ...baseWhere, completed: true },
        select: {
          performedAt: true,
          completed: true,
          distanceM: true,
        },
      });

  return aggregateIntoWindows(windows, logs, input.includeRpe);
}
