// Weekly analytics evolution of an Athlete inside a club (#363, #328, #439).
// Pure domain calculation and DB query: no role checks, no HTTP, no AuditLog
// (authorization and AuditLog live in #364).

import type { Prisma } from "@/generated/prisma/client";
import { SessionType } from "@/generated/prisma/enums";
import { withClubTimezone } from "@/lib/analytics/club-timezone";
import {
  type AnalyticsDateRangeFilter,
  calendarDayToEpochDays,
  countAlignedWeeks,
  MAX_ANALYTICS_RANGE_WEEKS,
  mondayOfCalendarDay,
} from "@/lib/analytics/filters";
import { trendFromWeeks, type VolumeTrend } from "@/lib/analytics/volume-trend";
import { isDbId } from "@/lib/permissions/is-db-id";
import { prisma } from "@/lib/prisma";
import {
  addCalendarDays,
  type ClubWeekWindow,
  clubMidnightToUtc,
  clubWeekMonday,
  clubWeekWindows,
  formatCalendarDay,
} from "@/lib/time/club-time";
import {
  calculateAveragePaceSecondsPerKm,
  parseIsoCalendarDay,
} from "@/lib/training/units";

export const WEEKLY_EVOLUTION_WEEKS = 6;

const CANONICAL_SESSION_TYPES: readonly SessionType[] = [
  SessionType.rodaje,
  SessionType.intervalos,
  SessionType.cuestas,
  SessionType.tirada_larga,
  SessionType.fartlek,
];

export type WeeklyWindow = ClubWeekWindow;

export type WeeklyEvolutionLogInput = {
  performedAt: Date;
  completed: boolean;
  distanceM: number | null;
  durationS?: number | null;
  sessionType?: SessionType;
  rpe?: number | null;
};

export type ComputeWeeklyEvolutionInput = {
  logs: readonly WeeklyEvolutionLogInput[];
  referenceDate: Date;
  timezone: string;
  includeRpe: boolean;
  range?: AnalyticsDateRangeFilter;
  sessionType?: SessionType;
};

export type GetAthleteWeeklyEvolutionInput = {
  athleteId: string;
  orgId: string;
  referenceDate?: Date;
  includeRpe: boolean;
  range?: AnalyticsDateRangeFilter;
  sessionType?: SessionType;
  db?: Prisma.TransactionClient;
};

export type WeeklyEvolutionPoint = {
  // ISO calendar date (YYYY-MM-DD) of the Monday starting this club week
  weekStart: string;
  // True only for the club week containing referenceDate in organization.timezone
  isCurrentWeek: boolean;
  // Sum of positive distanceM across completed logs in this club week
  volumeMeters: number;
  // Number of completed logs in this club week
  completedSessionsCount: number;
  // Weighted average pace in integer seconds/km from completed logs with
  // distanceM > 0 && durationS > 0; null otherwise
  averagePaceSecondsPerKm: number | null;
  // Mean of non-null rpe of completed logs in this club week when includeRpe is
  // true; null otherwise. RPE only exists on completed Sessions (#142)
  averageRpe: number | null;
};

export type WeeklyEvolutionSummary = {
  totalVolumeMeters: number;
  totalCompletedSessions: number;
  averagePaceSecondsPerKm: number | null;
  averageRpe: number | null;
};

export type SessionTypeDistributionItem = {
  sessionType: SessionType;
  volumeMeters: number;
  completedSessionsCount: number;
  sharePercent: number;
};

export type WeeklyEvolution = {
  // Consecutive natural club weeks in the selected range, ordered oldest to newest
  weeks: WeeklyEvolutionPoint[];
  // Last week in the selected range (weeks[weeks.length - 1])
  currentWeek: WeeklyEvolutionPoint;
  // Mean completed sessions per week across weeks.length (not rounded)
  weeklyFrequency: number;
  // Volume trend comparing last week to penultimate week (or no-reference when weeks.length === 1)
  volumeTrend: VolumeTrend;
  summary: WeeklyEvolutionSummary;
  bySessionType: SessionTypeDistributionItem[];
};

export function buildSixWeekWindows(referenceDate: Date, timezone: string): WeeklyWindow[] {
  return clubWeekWindows(referenceDate, timezone, WEEKLY_EVOLUTION_WEEKS);
}

export function buildClubWeekWindowsForRange(
  range: AnalyticsDateRangeFilter,
  referenceDate: Date,
  timezone: string,
): WeeklyWindow[] {
  if (Number.isNaN(referenceDate.getTime())) {
    throw new TypeError("Invalid date");
  }

  if (range.mode === "preset") {
    return clubWeekWindows(referenceDate, timezone, range.weeks);
  }

  const fromDay = parseIsoCalendarDay(range.from);
  const toDay = parseIsoCalendarDay(range.to);
  if (calendarDayToEpochDays(fromDay) > calendarDayToEpochDays(toDay)) {
    throw new Error("Custom range 'from' must not be after 'to'");
  }

  const weekCount = countAlignedWeeks(fromDay, toDay);
  if (weekCount > MAX_ANALYTICS_RANGE_WEEKS) {
    throw new Error(`Custom range cannot exceed ${MAX_ANALYTICS_RANGE_WEEKS} weeks`);
  }

  const fromMonday = mondayOfCalendarDay(fromDay);
  const mondayDays = Array.from({ length: weekCount + 1 }, (_, i) =>
    addCalendarDays(fromMonday, i * 7),
  );
  const boundaries = mondayDays.map((day) => clubMidnightToUtc(day, timezone));

  return Array.from({ length: weekCount }, (_, i) => ({
    weekStart: formatCalendarDay(mondayDays[i]),
    start: boundaries[i],
    end: boundaries[i + 1],
  }));
}

type WeekAccumulator = {
  weekStart: string;
  startMs: number;
  endMs: number;
  volumeMeters: number;
  completedSessionsCount: number;
  paceDistanceSum: number;
  paceDurationSum: number;
  rpeSum: number;
  rpeCount: number;
};

type SessionTypeAccumulator = {
  volumeMeters: number;
  completedSessionsCount: number;
};

function aggregateIntoWindows(
  windows: readonly WeeklyWindow[],
  logs: readonly WeeklyEvolutionLogInput[],
  includeRpe: boolean,
  currentClubWeekStart: string,
  sessionTypeFilter?: SessionType,
): WeeklyEvolution {
  const buckets: WeekAccumulator[] = windows.map((window) => ({
    weekStart: window.weekStart,
    startMs: window.start.getTime(),
    endMs: window.end.getTime(),
    volumeMeters: 0,
    completedSessionsCount: 0,
    paceDistanceSum: 0,
    paceDurationSum: 0,
    rpeSum: 0,
    rpeCount: 0,
  }));

  const typeTotals = new Map<SessionType, SessionTypeAccumulator>();
  for (const type of CANONICAL_SESSION_TYPES) {
    typeTotals.set(type, { volumeMeters: 0, completedSessionsCount: 0 });
  }

  let totalPaceDistanceSum = 0;
  let totalPaceDurationSum = 0;
  let totalRpeSum = 0;
  let totalRpeCount = 0;

  for (const log of logs) {
    if (sessionTypeFilter !== undefined && log.sessionType !== sessionTypeFilter) {
      continue;
    }

    const performedMs = log.performedAt.getTime();
    const bucket = buckets.find(
      (candidate) => performedMs >= candidate.startMs && performedMs < candidate.endMs,
    );
    if (!bucket) {
      continue;
    }

    // An incomplete log never counts, even if a direct write left it an RPE
    if (log.completed) {
      bucket.completedSessionsCount += 1;
      const positiveDistance =
        log.distanceM !== null && log.distanceM > 0 ? log.distanceM : 0;

      if (positiveDistance > 0) {
        bucket.volumeMeters += positiveDistance;
        if (
          log.durationS !== undefined &&
          log.durationS !== null &&
          log.durationS > 0
        ) {
          bucket.paceDistanceSum += positiveDistance;
          bucket.paceDurationSum += log.durationS;
          totalPaceDistanceSum += positiveDistance;
          totalPaceDurationSum += log.durationS;
        }
      }

      if (log.sessionType !== undefined) {
        const typeAcc = typeTotals.get(log.sessionType);
        if (typeAcc) {
          typeAcc.completedSessionsCount += 1;
          typeAcc.volumeMeters += positiveDistance;
        }
      }

      if (includeRpe && log.rpe !== undefined && log.rpe !== null) {
        bucket.rpeSum += log.rpe;
        bucket.rpeCount += 1;
        totalRpeSum += log.rpe;
        totalRpeCount += 1;
      }
    }
  }

  let totalVolumeMeters = 0;
  let totalCompletedSessions = 0;
  const weeks: WeeklyEvolutionPoint[] = buckets.map((bucket) => {
    totalVolumeMeters += bucket.volumeMeters;
    totalCompletedSessions += bucket.completedSessionsCount;
    return {
      weekStart: bucket.weekStart,
      isCurrentWeek: bucket.weekStart === currentClubWeekStart,
      volumeMeters: bucket.volumeMeters,
      completedSessionsCount: bucket.completedSessionsCount,
      averagePaceSecondsPerKm: calculateAveragePaceSecondsPerKm(
        bucket.paceDistanceSum,
        bucket.paceDurationSum,
      ),
      averageRpe:
        includeRpe && bucket.rpeCount > 0 ? bucket.rpeSum / bucket.rpeCount : null,
    };
  });

  const lastWeek = weeks[weeks.length - 1];
  const currentWeek = { ...lastWeek };
  const rawVolumeTrend: VolumeTrend =
    weeks.length === 1
      ? {
          currentWeekMeters: lastWeek.volumeMeters,
          previousWeekMeters: 0,
          deltaPercent: null,
          volumeAlertTriggered: false,
        }
      : trendFromWeeks(lastWeek.volumeMeters, weeks[weeks.length - 2].volumeMeters);

  // Volume Alert evaluates total weekly volume (CONTEXT.md), never a single SessionType filter.
  const volumeTrend: VolumeTrend =
    sessionTypeFilter !== undefined
      ? { ...rawVolumeTrend, volumeAlertTriggered: false }
      : rawVolumeTrend;

  const bySessionType: SessionTypeDistributionItem[] = [];
  for (const sessionType of CANONICAL_SESSION_TYPES) {
    const acc = typeTotals.get(sessionType);
    if (!acc || acc.completedSessionsCount === 0) {
      continue;
    }
    bySessionType.push({
      sessionType,
      volumeMeters: acc.volumeMeters,
      completedSessionsCount: acc.completedSessionsCount,
      sharePercent:
        totalVolumeMeters > 0 ? (acc.volumeMeters / totalVolumeMeters) * 100 : 0,
    });
  }

  return {
    weeks,
    currentWeek,
    weeklyFrequency: totalCompletedSessions / weeks.length,
    volumeTrend,
    summary: {
      totalVolumeMeters,
      totalCompletedSessions,
      averagePaceSecondsPerKm: calculateAveragePaceSecondsPerKm(
        totalPaceDistanceSum,
        totalPaceDurationSum,
      ),
      averageRpe: includeRpe && totalRpeCount > 0 ? totalRpeSum / totalRpeCount : null,
    },
    bySessionType,
  };
}

export function computeWeeklyEvolution(
  input: ComputeWeeklyEvolutionInput,
): WeeklyEvolution {
  const range: AnalyticsDateRangeFilter = input.range ?? {
    mode: "preset",
    weeks: WEEKLY_EVOLUTION_WEEKS,
  };
  const windows = buildClubWeekWindowsForRange(
    range,
    input.referenceDate,
    input.timezone,
  );
  const currentClubWeekStart = formatCalendarDay(
    clubWeekMonday(input.referenceDate, input.timezone),
  );
  return aggregateIntoWindows(
    windows,
    input.logs,
    input.includeRpe,
    currentClubWeekStart,
    input.sessionType,
  );
}

/**
 * Queries and aggregates an Athlete's weekly evolution within a club (#363, #439).
 * Pure domain query: callers must enforce permissions, club membership,
 * health consent (includeRpe), and AuditLog (#364).
 */
export async function getAthleteWeeklyEvolution(
  input: GetAthleteWeeklyEvolutionInput,
): Promise<WeeklyEvolution> {
  const referenceDate = input.referenceDate ?? new Date();
  const db = input.db ?? prisma;
  const range: AnalyticsDateRangeFilter = input.range ?? {
    mode: "preset",
    weeks: WEEKLY_EVOLUTION_WEEKS,
  };

  const { windows, currentClubWeekStart } = await withClubTimezone(
    input.orgId,
    referenceDate,
    db,
    (timezone) => ({
      windows: buildClubWeekWindowsForRange(range, referenceDate, timezone),
      currentClubWeekStart: formatCalendarDay(
        clubWeekMonday(referenceDate, timezone),
      ),
    }),
  );

  // Malformed athleteId would make Postgres fail on uuid syntax; treat as no logs
  if (!isDbId(input.athleteId)) {
    return aggregateIntoWindows(
      windows,
      [],
      input.includeRpe,
      currentClubWeekStart,
      input.sessionType,
    );
  }

  const windowStart = windows[0].start;
  const windowEnd = windows[windows.length - 1].end;
  const baseWhere = {
    athleteId: input.athleteId,
    session: {
      orgId: input.orgId,
      ...(input.sessionType !== undefined ? { sessionType: input.sessionType } : {}),
    },
    performedAt: { gte: windowStart, lt: windowEnd },
    // Incomplete logs count for nothing, so their RPE is never read (#383)
    completed: true,
  };

  // Data minimization (#363, CODING_STANDARDS.md): when includeRpe is false,
  // never select rpe from session_logs.
  const logs: WeeklyEvolutionLogInput[] = input.includeRpe
    ? (
        await db.sessionLog.findMany({
          where: baseWhere,
          select: {
            performedAt: true,
            completed: true,
            distanceM: true,
            durationS: true,
            rpe: true,
            session: { select: { sessionType: true } },
          },
        })
      ).map((row) => ({
        performedAt: row.performedAt,
        completed: row.completed,
        distanceM: row.distanceM,
        durationS: row.durationS,
        rpe: row.rpe,
        sessionType: row.session.sessionType,
      }))
    : (
        await db.sessionLog.findMany({
          where: baseWhere,
          select: {
            performedAt: true,
            completed: true,
            distanceM: true,
            durationS: true,
            session: { select: { sessionType: true } },
          },
        })
      ).map((row) => ({
        performedAt: row.performedAt,
        completed: row.completed,
        distanceM: row.distanceM,
        durationS: row.durationS,
        sessionType: row.session.sessionType,
      }));

  return aggregateIntoWindows(
    windows,
    logs,
    input.includeRpe,
    currentClubWeekStart,
    input.sessionType,
  );
}
