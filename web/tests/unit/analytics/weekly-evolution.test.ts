import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import {
  buildSixWeekWindows,
  computeWeeklyEvolution,
  getAthleteWeeklyEvolution,
} from "@/lib/analytics/weekly-evolution";

describe("buildSixWeekWindows", () => {
  it("builds 6 consecutive Monday-to-Monday club windows ordered oldest to newest across an autumn DST transition", () => {
    // Wednesday 4 Nov 2026 in Europe/Madrid (CET, UTC+1).
    // Current week starts Monday 2026-11-02; 5 weeks earlier is Monday 2026-09-28 (CEST, UTC+2).
    // Summer time ends Sunday 25 Oct 2026, so the week of 2026-10-19 lasts 169 hours.
    const windows = buildSixWeekWindows(new Date("2026-11-04T12:00:00.000Z"), "Europe/Madrid");

    expect(windows).toEqual([
      {
        weekStart: "2026-09-28",
        start: new Date("2026-09-27T22:00:00.000Z"),
        end: new Date("2026-10-04T22:00:00.000Z"),
      },
      {
        weekStart: "2026-10-05",
        start: new Date("2026-10-04T22:00:00.000Z"),
        end: new Date("2026-10-11T22:00:00.000Z"),
      },
      {
        weekStart: "2026-10-12",
        start: new Date("2026-10-11T22:00:00.000Z"),
        end: new Date("2026-10-18T22:00:00.000Z"),
      },
      {
        weekStart: "2026-10-19",
        start: new Date("2026-10-18T22:00:00.000Z"),
        end: new Date("2026-10-25T23:00:00.000Z"),
      },
      {
        weekStart: "2026-10-26",
        start: new Date("2026-10-25T23:00:00.000Z"),
        end: new Date("2026-11-01T23:00:00.000Z"),
      },
      {
        weekStart: "2026-11-02",
        start: new Date("2026-11-01T23:00:00.000Z"),
        end: new Date("2026-11-08T23:00:00.000Z"),
      },
    ]);
  });

  it("handles a spring DST transition (167-hour week) and year boundaries", () => {
    // Wednesday 1 Apr 2026 in Europe/Madrid (CEST, UTC+2).
    // Spring forward happens Sunday 29 Mar 2026, so week 2026-03-23 lasts 167 hours.
    const spring = buildSixWeekWindows(new Date("2026-04-01T12:00:00.000Z"), "Europe/Madrid");
    expect(spring.map((w) => w.weekStart)).toEqual([
      "2026-02-23",
      "2026-03-02",
      "2026-03-09",
      "2026-03-16",
      "2026-03-23",
      "2026-03-30",
    ]);
    // Week 2026-03-23: Mon 23 Mar 00:00 CET (22 Mar 23:00Z) to Mon 30 Mar 00:00 CEST (29 Mar 22:00Z)
    expect(spring[4]).toEqual({
      weekStart: "2026-03-23",
      start: new Date("2026-03-22T23:00:00.000Z"),
      end: new Date("2026-03-29T22:00:00.000Z"),
    });
    expect(spring[4].end.getTime() - spring[4].start.getTime()).toBe(167 * 60 * 60 * 1000);

    // 23:30 UTC on 31 Dec 2026 is already 00:30 on Friday 1 Jan 2027 in Madrid (week of Mon 28 Dec 2026)
    const yearBoundary = buildSixWeekWindows(new Date("2026-12-31T23:30:00.000Z"), "Europe/Madrid");
    expect(yearBoundary.map((w) => w.weekStart)).toEqual([
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ]);
    expect(yearBoundary[5].end).toEqual(new Date("2027-01-03T23:00:00.000Z"));
  });

  it("respects west-of-UTC club timezones when UTC date differs from club date", () => {
    // Monday 2026-10-12 01:00 UTC is still Sunday 2026-10-11 21:00 EDT in America/New_York,
    // so the current club week is Monday 2026-10-05, not 2026-10-12.
    const windows = buildSixWeekWindows(new Date("2026-10-12T01:00:00.000Z"), "America/New_York");
    expect(windows[5]).toEqual({
      weekStart: "2026-10-05",
      start: new Date("2026-10-05T04:00:00.000Z"),
      end: new Date("2026-10-12T04:00:00.000Z"),
    });
    expect(windows[0].weekStart).toBe("2026-08-31");
  });

  it("handles exact Monday 00:00 and Sunday 23:59:59.999 reference dates and Southern Hemisphere DST", () => {
    // Exact Monday 00:00 CET and Sunday 23:59:59.999 CET both resolve to the same club week 2026-11-02
    const mondayStart = buildSixWeekWindows(new Date("2026-11-01T23:00:00.000Z"), "Europe/Madrid");
    const sundayEnd = buildSixWeekWindows(new Date("2026-11-08T22:59:59.999Z"), "Europe/Madrid");
    expect(mondayStart).toEqual(sundayEnd);
    expect(mondayStart[5].weekStart).toBe("2026-11-02");

    // America/Santiago jumps from Saturday 23:59:59 (-04) to Sunday 01:00 (-03) on 6 Sep 2026
    // Week 2026-08-31 runs Mon 31 Aug 00:00 (-04, 04:00Z) to Mon 7 Sep 00:00 (-03, 03:00Z) = 167h
    const santiago = buildSixWeekWindows(new Date("2026-09-09T12:00:00.000Z"), "America/Santiago");
    expect(santiago[4]).toEqual({
      weekStart: "2026-08-31",
      start: new Date("2026-08-31T04:00:00.000Z"),
      end: new Date("2026-09-07T03:00:00.000Z"),
    });
    expect(santiago[4].end.getTime() - santiago[4].start.getTime()).toBe(167 * 60 * 60 * 1000);
  });

  it("rejects invalid dates and invalid timezones", () => {
    expect(() => buildSixWeekWindows(new Date("not-a-date"), "Europe/Madrid")).toThrow(TypeError);
    expect(() => buildSixWeekWindows(new Date("2026-11-04T12:00:00.000Z"), "Madrid")).toThrow(RangeError);
  });
});

describe("computeWeeklyEvolution", () => {
  const referenceDate = new Date("2026-11-04T12:00:00.000Z"); // Wed 4 Nov 2026 in Europe/Madrid
  const timezone = "Europe/Madrid";

  it("returns 6 empty weeks and zeroed summary when there are no logs", () => {
    const result = computeWeeklyEvolution({
      logs: [],
      referenceDate,
      timezone,
      includeRpe: true,
    });

    expect(result.weeks).toEqual([
      { weekStart: "2026-09-28", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-05", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-12", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-19", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-26", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-11-02", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    ]);
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 0,
      completedSessionsCount: 0,
      averageRpe: null,
    });
    expect(result.weeklyFrequency).toBe(0);
    expect(result.volumeTrend).toEqual({
      currentWeekMeters: 0,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
  });

  it("aggregates volume, completed sessions, average RPE, frequency, and trend across 6 weeks", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      logs: [
        // Week 0 (2026-09-28)
        { performedAt: new Date("2026-09-29T10:00:00.000Z"), completed: true, distanceM: 8000, rpe: 5 },
        // Week 2 (2026-10-12) - unsorted input order
        { performedAt: new Date("2026-10-14T10:00:00.000Z"), completed: true, distanceM: 12000, rpe: 7 },
        { performedAt: new Date("2026-10-16T10:00:00.000Z"), completed: true, distanceM: 6000, rpe: 5 },
        // Week 4 (2026-10-26, previous week)
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 10000, rpe: 6 },
        // Week 5 (2026-11-02, current week) - >10% jump over 10000m
        { performedAt: new Date("2026-11-02T10:00:00.000Z"), completed: true, distanceM: 6000, rpe: 4 },
        { performedAt: new Date("2026-11-04T10:00:00.000Z"), completed: true, distanceM: 5500, rpe: 7 },
      ],
    });

    expect(result.weeks).toEqual([
      { weekStart: "2026-09-28", volumeMeters: 8000, completedSessionsCount: 1, averageRpe: 5 },
      { weekStart: "2026-10-05", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-12", volumeMeters: 18000, completedSessionsCount: 2, averageRpe: 6 },
      { weekStart: "2026-10-19", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-26", volumeMeters: 10000, completedSessionsCount: 1, averageRpe: 6 },
      { weekStart: "2026-11-02", volumeMeters: 11500, completedSessionsCount: 2, averageRpe: 5.5 },
    ]);
    expect(result.currentWeek).toEqual(result.weeks[5]);
    // 6 completed sessions across 6 weeks
    expect(result.weeklyFrequency).toBe(1);
    expect(result.volumeTrend).toEqual({
      currentWeekMeters: 11500,
      previousWeekMeters: 10000,
      deltaPercent: 15,
      volumeAlertTriggered: true,
    });
  });

  it("excludes completed:false from volume, completed count and averageRpe, and ignores non-positive or null distances", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      logs: [
        // Incomplete with positive distance and RPE: the app does not allow it
        // (#142), but a direct write to the database still can
        { performedAt: new Date("2026-11-02T08:00:00.000Z"), completed: false, distanceM: 4000, rpe: 8 },
        // Completed with null distance and null RPE
        { performedAt: new Date("2026-11-02T12:00:00.000Z"), completed: true, distanceM: null, rpe: null },
        // Completed with zero distance
        { performedAt: new Date("2026-11-03T08:00:00.000Z"), completed: true, distanceM: 0, rpe: 4 },
        // Completed with negative distance (must not subtract volume)
        { performedAt: new Date("2026-11-03T12:00:00.000Z"), completed: true, distanceM: -500, rpe: null },
        // Completed with valid distance
        { performedAt: new Date("2026-11-04T08:00:00.000Z"), completed: true, distanceM: 5000, rpe: 6 },
      ],
    });

    // Only the 4 completed logs count in completedSessionsCount; only 5000m counts in volumeMeters
    // RPE of completed logs in current week: 4, 6 -> mean 5 (the 8 of the
    // incomplete log does not count)
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 5000,
      completedSessionsCount: 4,
      averageRpe: 5,
    });
    expect(result.weeklyFrequency).toBeCloseTo(4 / 6, 10);
  });

  it("returns averageRpe: null for all weeks when includeRpe is false, even if logs carry rpe", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      logs: [
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 5000, rpe: 7 },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 6000, rpe: 8 },
      ],
    });

    expect(result.weeks.every((w) => w.averageRpe === null)).toBe(true);
    expect(result.currentWeek.averageRpe).toBeNull();
    expect(result.currentWeek.volumeMeters).toBe(6000);
    expect(result.currentWeek.completedSessionsCount).toBe(1);
  });

  it("assigns logs strictly inside [start, end) boundaries across DST transitions and ignores out-of-window logs", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      logs: [
        // 1ms before oldest week start (Mon 28 Sep 00:00 CEST = 27 Sep 22:00Z): excluded
        { performedAt: new Date("2026-09-27T21:59:59.999Z"), completed: true, distanceM: 9999, rpe: 9 },
        // Exact start of oldest week (week 0): included
        { performedAt: new Date("2026-09-27T22:00:00.000Z"), completed: true, distanceM: 1000, rpe: 4 },
        // 1ms before Mon 26 Oct 00:00 CET (25 Oct 23:00Z, after DST fall-back): week 3 (2026-10-19)
        { performedAt: new Date("2026-10-25T22:59:59.999Z"), completed: true, distanceM: 2000, rpe: 5 },
        // Exact Mon 26 Oct 00:00 CET: week 4 (2026-10-26)
        { performedAt: new Date("2026-10-25T23:00:00.000Z"), completed: true, distanceM: 3000, rpe: 6 },
        // 1ms before end of current week (Mon 9 Nov 00:00 CET = 8 Nov 23:00Z): week 5
        { performedAt: new Date("2026-11-08T22:59:59.999Z"), completed: true, distanceM: 4000, rpe: 7 },
        // Exact end of current week: excluded
        { performedAt: new Date("2026-11-08T23:00:00.000Z"), completed: true, distanceM: 8888, rpe: 10 },
      ],
    });

    expect(result.weeks.map((w) => w.volumeMeters)).toEqual([1000, 0, 0, 2000, 3000, 4000]);
    expect(result.weeks.map((w) => w.completedSessionsCount)).toEqual([1, 0, 0, 1, 1, 1]);
    expect(result.weeks.map((w) => w.averageRpe)).toEqual([4, null, null, 5, 6, 7]);
  });

  it("matches volume alert rules for exact 10%, >10%, negative delta, and zero previous week", () => {
    const runTrend = (previousMeters: number, currentMeters: number) =>
      computeWeeklyEvolution({
        referenceDate,
        timezone,
        includeRpe: false,
        logs: [
          ...(previousMeters > 0
            ? [{ performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: previousMeters }]
            : []),
          ...(currentMeters > 0
            ? [{ performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: currentMeters }]
            : []),
        ],
      }).volumeTrend;

    expect(runTrend(1000, 1100)).toEqual({
      currentWeekMeters: 1100,
      previousWeekMeters: 1000,
      deltaPercent: 10,
      volumeAlertTriggered: false,
    });
    expect(runTrend(3000, 3300)).toEqual({
      currentWeekMeters: 3300,
      previousWeekMeters: 3000,
      deltaPercent: 10,
      volumeAlertTriggered: false,
    });
    expect(runTrend(1000, 1101)).toEqual({
      currentWeekMeters: 1101,
      previousWeekMeters: 1000,
      deltaPercent: expect.closeTo(10.1, 10),
      volumeAlertTriggered: true,
    });
    expect(runTrend(2000, 1500)).toEqual({
      currentWeekMeters: 1500,
      previousWeekMeters: 2000,
      deltaPercent: -25,
      volumeAlertTriggered: false,
    });
    expect(runTrend(0, 5000)).toEqual({
      currentWeekMeters: 5000,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
    expect(runTrend(5000, 0)).toEqual({
      currentWeekMeters: 0,
      previousWeekMeters: 5000,
      deltaPercent: -100,
      volumeAlertTriggered: false,
    });
  });

  it("does not alias currentWeek object to weeks[5] and ignores logs with invalid performedAt", () => {
    const result = computeWeeklyEvolution({
      logs: [
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 5000, rpe: 6 },
        { performedAt: new Date("invalid"), completed: true, distanceM: 9000, rpe: 9 },
      ],
      referenceDate,
      timezone,
      includeRpe: true,
    });

    expect(result.currentWeek).not.toBe(result.weeks[5]);
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 5000,
      completedSessionsCount: 1,
      averageRpe: 6,
    });
  });
});

describe("getAthleteWeeklyEvolution (query minimization and validation)", () => {
  const orgId = "36300000-0000-4000-8000-000000000010";
  const athleteId = "36300000-0000-4000-8000-000000000001";
  const referenceDate = new Date("2026-11-04T12:00:00.000Z");

  function createFakeDb(timezone: string | null = "Europe/Madrid", rows: unknown[] = []) {
    const findUnique = vi.fn().mockResolvedValue(timezone === null ? null : { timezone });
    const findMany = vi.fn().mockResolvedValue(rows);
    const db = {
      organization: { findUnique },
      sessionLog: { findMany },
    } as unknown as Prisma.TransactionClient;
    return { db, findUnique, findMany };
  }

  it("does not select rpe in the database query when includeRpe is false", async () => {
    const { db, findMany } = createFakeDb("Europe/Madrid", [
      { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 8000 },
    ]);

    const result = await getAthleteWeeklyEvolution({
      athleteId,
      orgId,
      referenceDate,
      includeRpe: false,
      db,
    });

    expect(findMany).toHaveBeenCalledTimes(1);
    const queryArg = findMany.mock.calls[0][0];
    expect(queryArg.select).toEqual({
      performedAt: true,
      completed: true,
      distanceM: true,
    });
    expect("rpe" in queryArg.select).toBe(false);
    expect(queryArg.where).toEqual({
      athleteId,
      completed: true,
      session: { orgId },
      performedAt: {
        gte: new Date("2026-09-27T22:00:00.000Z"),
        lt: new Date("2026-11-08T23:00:00.000Z"),
      },
    });
    expect(result.currentWeek.volumeMeters).toBe(8000);
    expect(result.weeks.every((w) => w.averageRpe === null)).toBe(true);
  });

  it("selects rpe and queries only completed logs in the 6-week window when includeRpe is true", async () => {
    const { db, findMany } = createFakeDb("Europe/Madrid", [
      { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 8000, rpe: 6 },
    ]);

    const result = await getAthleteWeeklyEvolution({
      athleteId,
      orgId,
      referenceDate,
      includeRpe: true,
      db,
    });

    expect(findMany).toHaveBeenCalledTimes(1);
    const queryArg = findMany.mock.calls[0][0];
    expect(queryArg.select).toEqual({
      performedAt: true,
      completed: true,
      distanceM: true,
      rpe: true,
    });
    // Incomplete logs count for nothing, so their RPE is never read (#383)
    expect(queryArg.where).toEqual({
      athleteId,
      completed: true,
      session: { orgId },
      performedAt: {
        gte: new Date("2026-09-27T22:00:00.000Z"),
        lt: new Date("2026-11-08T23:00:00.000Z"),
      },
    });
    expect(result.currentWeek.averageRpe).toBe(6);
  });

  it("throws Invalid date before querying the database", async () => {
    const { db, findUnique, findMany } = createFakeDb();

    await expect(
      getAthleteWeeklyEvolution({
        athleteId,
        orgId,
        referenceDate: new Date("invalid"),
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow(new TypeError("Invalid date"));

    expect(findUnique).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("throws when organization does not exist without querying session logs", async () => {
    const { db, findMany } = createFakeDb(null);

    await expect(
      getAthleteWeeklyEvolution({
        athleteId,
        orgId,
        referenceDate,
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow(`Organization ${orgId} not found`);

    expect(findMany).not.toHaveBeenCalled();
  });

  it("defaults referenceDate to the current clock when omitted", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-04T12:00:00.000Z"));
      const { db, findMany } = createFakeDb("Europe/Madrid", []);

      const result = await getAthleteWeeklyEvolution({
        athleteId,
        orgId,
        includeRpe: false,
        db,
      });

      expect(result.currentWeek.weekStart).toBe("2026-11-02");
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany.mock.calls[0][0].where.performedAt).toEqual({
        gte: new Date("2026-09-27T22:00:00.000Z"),
        lt: new Date("2026-11-08T23:00:00.000Z"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws an organization timezone error without querying session logs when timezone is invalid", async () => {
    const { db, findMany } = createFakeDb("Madrid");

    await expect(
      getAthleteWeeklyEvolution({
        athleteId,
        orgId,
        referenceDate,
        includeRpe: true,
        db,
      }),
    ).rejects.toThrow(`Organization ${orgId} has an invalid timezone`);

    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects a malformed orgId before querying the database", async () => {
    const { db, findUnique, findMany } = createFakeDb();

    await expect(
      getAthleteWeeklyEvolution({
        athleteId,
        orgId: "not-a-uuid",
        referenceDate,
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow("Organization not-a-uuid not found");

    expect(findUnique).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("returns 6 empty weeks without querying session logs when athleteId is malformed", async () => {
    const { db, findUnique, findMany } = createFakeDb("Europe/Madrid");

    const result = await getAthleteWeeklyEvolution({
      athleteId: "not-a-uuid",
      orgId,
      referenceDate,
      includeRpe: true,
      db,
    });

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    expect(result.weeks).toHaveLength(6);
    expect(result.weeklyFrequency).toBe(0);
    expect(result.currentWeek.volumeMeters).toBe(0);
    expect(result.currentWeek.averageRpe).toBeNull();
  });
});
