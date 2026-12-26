import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { SessionType } from "@/generated/prisma/enums";
import {
  buildClubWeekWindowsForRange,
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

describe("buildClubWeekWindowsForRange", () => {
  const referenceDate = new Date("2026-11-04T12:00:00.000Z");

  it("builds 4, 6, and 12 preset club weeks ending on referenceDate's club week", () => {
    const four = buildClubWeekWindowsForRange({ mode: "preset", weeks: 4 }, referenceDate, "Europe/Madrid");
    expect(four).toHaveLength(4);
    expect(four[0].weekStart).toBe("2026-10-12");
    expect(four[3].weekStart).toBe("2026-11-02");

    const six = buildClubWeekWindowsForRange({ mode: "preset", weeks: 6 }, referenceDate, "Europe/Madrid");
    expect(six).toEqual(buildSixWeekWindows(referenceDate, "Europe/Madrid"));

    const twelve = buildClubWeekWindowsForRange({ mode: "preset", weeks: 12 }, referenceDate, "Europe/Madrid");
    expect(twelve).toHaveLength(12);
    expect(twelve[0].weekStart).toBe("2026-08-17");
    expect(twelve[11].weekStart).toBe("2026-11-02");
  });

  it("aligns custom [from, to] ranges to Monday 00:00 -> Monday 00:00 in club timezone across DST", () => {
    // 2026-10-21 (Wed) to 2026-11-01 (Sun) -> 2 club weeks: 2026-10-19 (169h DST fall-back) and 2026-10-26
    const custom = buildClubWeekWindowsForRange(
      { mode: "custom", from: "2026-10-21", to: "2026-11-01" },
      referenceDate,
      "Europe/Madrid",
    );
    expect(custom).toEqual([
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
    ]);

    // Single-week custom range in west-of-UTC timezone
    const singleNy = buildClubWeekWindowsForRange(
      { mode: "custom", from: "2026-10-07", to: "2026-10-11" },
      referenceDate,
      "America/New_York",
    );
    expect(singleNy).toEqual([
      {
        weekStart: "2026-10-05",
        start: new Date("2026-10-05T04:00:00.000Z"),
        end: new Date("2026-10-12T04:00:00.000Z"),
      },
    ]);

    // Maximum 52 aligned weeks
    const fiftyTwo = buildClubWeekWindowsForRange(
      { mode: "custom", from: "2026-01-05", to: "2027-01-03" },
      referenceDate,
      "Europe/Madrid",
    );
    expect(fiftyTwo).toHaveLength(52);
  });

  it("rejects invalid dates, reversed ranges, >52 weeks, and invalid timezones", () => {
    expect(() =>
      buildClubWeekWindowsForRange(
        { mode: "custom", from: "2026-10-01", to: "2026-10-10" },
        new Date("invalid"),
        "Europe/Madrid",
      ),
    ).toThrow(TypeError);

    expect(() =>
      buildClubWeekWindowsForRange(
        { mode: "custom", from: "2026-10-10", to: "2026-10-01" },
        referenceDate,
        "Europe/Madrid",
      ),
    ).toThrow("Custom range 'from' must not be after 'to'");

    expect(() =>
      buildClubWeekWindowsForRange(
        { mode: "custom", from: "2026-01-05", to: "2027-01-04" },
        referenceDate,
        "Europe/Madrid",
      ),
    ).toThrow("Custom range cannot exceed 52 weeks");

    expect(() =>
      buildClubWeekWindowsForRange(
        { mode: "custom", from: "2026-10-01", to: "2026-10-10" },
        referenceDate,
        "Madrid",
      ),
    ).toThrow(RangeError);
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
      { weekStart: "2026-09-28", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-05", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-12", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-11-02", isCurrentWeek: true, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
    ]);
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      isCurrentWeek: true,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    });
    expect(result.weeklyFrequency).toBe(0);
    expect(result.volumeTrend).toEqual({
      currentWeekMeters: 0,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
    expect(result.summary).toEqual({
      totalVolumeMeters: 0,
      totalCompletedSessions: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    });
    expect(result.bySessionType).toEqual([]);
  });

  it("aggregates volume, completed sessions, weighted pace, average RPE, summary, bySessionType, frequency, and trend across 6 weeks", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      logs: [
        // Week 0 (2026-09-28): 8km in 40m = 300 s/km
        { performedAt: new Date("2026-09-29T10:00:00.000Z"), completed: true, distanceM: 8000, durationS: 2400, sessionType: SessionType.rodaje, rpe: 5 },
        // Week 2 (2026-10-12) - unsorted input order: (3000+1800)=4800s / 18km = 267 s/km
        { performedAt: new Date("2026-10-14T10:00:00.000Z"), completed: true, distanceM: 12000, durationS: 3000, sessionType: SessionType.tirada_larga, rpe: 7 },
        { performedAt: new Date("2026-10-16T10:00:00.000Z"), completed: true, distanceM: 6000, durationS: 1800, sessionType: SessionType.intervalos, rpe: 5 },
        // Week 4 (2026-10-26, previous week): 10km without durationS -> pace null
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 10000, durationS: null, sessionType: SessionType.rodaje, rpe: 6 },
        // Week 5 (2026-11-02, current week) - >10% jump over 10000m: (1800+1650)=3450s / 11.5km = 300 s/km
        { performedAt: new Date("2026-11-02T10:00:00.000Z"), completed: true, distanceM: 6000, durationS: 1800, sessionType: SessionType.cuestas, rpe: 4 },
        { performedAt: new Date("2026-11-04T10:00:00.000Z"), completed: true, distanceM: 5500, durationS: 1650, sessionType: SessionType.fartlek, rpe: 7 },
      ],
    });

    expect(result.weeks).toEqual([
      { weekStart: "2026-09-28", isCurrentWeek: false, volumeMeters: 8000, completedSessionsCount: 1, averagePaceSecondsPerKm: 300, averageRpe: 5 },
      { weekStart: "2026-10-05", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-12", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 267, averageRpe: 6 },
      { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 0, completedSessionsCount: 0, averagePaceSecondsPerKm: null, averageRpe: null },
      { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 10000, completedSessionsCount: 1, averagePaceSecondsPerKm: null, averageRpe: 6 },
      { weekStart: "2026-11-02", isCurrentWeek: true, volumeMeters: 11500, completedSessionsCount: 2, averagePaceSecondsPerKm: 300, averageRpe: 5.5 },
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
    // Weighted pace excludes the 10km log without durationS: (2400+3000+1800+1800+1650)=10650s / 37.5km = 284 s/km
    expect(result.summary).toEqual({
      totalVolumeMeters: 47500,
      totalCompletedSessions: 6,
      averagePaceSecondsPerKm: 284,
      averageRpe: (5 + 7 + 5 + 6 + 4 + 7) / 6,
    });
    // Canonical order: rodaje, intervalos, cuestas, tirada_larga, fartlek
    expect(result.bySessionType).toEqual([
      { sessionType: SessionType.rodaje, volumeMeters: 18000, completedSessionsCount: 2, sharePercent: (18000 / 47500) * 100 },
      { sessionType: SessionType.intervalos, volumeMeters: 6000, completedSessionsCount: 1, sharePercent: (6000 / 47500) * 100 },
      { sessionType: SessionType.cuestas, volumeMeters: 6000, completedSessionsCount: 1, sharePercent: (6000 / 47500) * 100 },
      { sessionType: SessionType.tirada_larga, volumeMeters: 12000, completedSessionsCount: 1, sharePercent: (12000 / 47500) * 100 },
      { sessionType: SessionType.fartlek, volumeMeters: 5500, completedSessionsCount: 1, sharePercent: (5500 / 47500) * 100 },
    ]);
  });

  it("supports 1-week custom range without TypeError and preserves null deltaPercent", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      range: { mode: "custom", from: "2026-10-12", to: "2026-10-16" },
      logs: [
        { performedAt: new Date("2026-10-13T10:00:00.000Z"), completed: true, distanceM: 10000, durationS: 3000, sessionType: SessionType.rodaje, rpe: 6 },
        { performedAt: new Date("2026-10-15T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1200, sessionType: SessionType.intervalos, rpe: 8 },
      ],
    });

    expect(result.weeks).toHaveLength(1);
    expect(result.weeks[0]).toEqual({
      weekStart: "2026-10-12",
      isCurrentWeek: false,
      volumeMeters: 15000,
      completedSessionsCount: 2,
      averagePaceSecondsPerKm: 280,
      averageRpe: 7,
    });
    expect(result.currentWeek).toEqual(result.weeks[0]);
    expect(result.weeklyFrequency).toBe(2);
    expect(result.volumeTrend).toEqual({
      currentWeekMeters: 15000,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
  });

  it("supports 4-week and 12-week presets with accurate weeklyFrequency divisor and historical custom isCurrentWeek=false", () => {
    const fourWeeks = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      range: { mode: "preset", weeks: 4 },
      logs: [
        { performedAt: new Date("2026-10-14T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500 },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500 },
      ],
    });
    expect(fourWeeks.weeks).toHaveLength(4);
    expect(fourWeeks.weeklyFrequency).toBe(2 / 4);
    expect(fourWeeks.weeks.map((w) => w.isCurrentWeek)).toEqual([false, false, false, true]);

    const twelveWeeks = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      range: { mode: "preset", weeks: 12 },
      logs: [
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 10000, durationS: 3000 },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 12000, durationS: 3600 },
      ],
    });
    expect(twelveWeeks.weeks).toHaveLength(12);
    expect(twelveWeeks.weeklyFrequency).toBe(2 / 12);
    expect(twelveWeeks.volumeTrend).toEqual({
      currentWeekMeters: 12000,
      previousWeekMeters: 10000,
      deltaPercent: 20,
      volumeAlertTriggered: true,
    });

    const historical = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      range: { mode: "custom", from: "2026-09-01", to: "2026-09-20" },
      logs: [],
    });
    expect(historical.weeks).toHaveLength(3);
    expect(historical.weeks.every((w) => w.isCurrentWeek === false)).toBe(true);
    expect(historical.currentWeek.isCurrentWeek).toBe(false);
  });

  it("filters by sessionType when provided and handles zero-volume bySessionType / omitted sessionType", () => {
    const filtered = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      sessionType: SessionType.intervalos,
      logs: [
        { performedAt: new Date("2026-11-02T10:00:00.000Z"), completed: true, distanceM: 10000, durationS: 3000, sessionType: SessionType.rodaje, rpe: 5 },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 4000, durationS: 1000, sessionType: SessionType.intervalos, rpe: 8 },
        { performedAt: new Date("2026-11-04T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500, rpe: 6 },
      ],
    });

    expect(filtered.summary).toEqual({
      totalVolumeMeters: 4000,
      totalCompletedSessions: 1,
      averagePaceSecondsPerKm: 250,
      averageRpe: 8,
    });
    expect(filtered.bySessionType).toEqual([
      { sessionType: SessionType.intervalos, volumeMeters: 4000, completedSessionsCount: 1, sharePercent: 100 },
    ]);

    // Without sessionType filter: logs missing sessionType still count in weekly totals but are skipped in bySessionType,
    // and zero-volume sessions yield sharePercent: 0
    const zeroVolume = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      logs: [
        { performedAt: new Date("2026-11-02T10:00:00.000Z"), completed: true, distanceM: null, durationS: 1200, sessionType: SessionType.cuestas },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 0, durationS: 600 },
      ],
    });
    expect(zeroVolume.summary).toEqual({
      totalVolumeMeters: 0,
      totalCompletedSessions: 2,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    });
    expect(zeroVolume.bySessionType).toEqual([
      { sessionType: SessionType.cuestas, volumeMeters: 0, completedSessionsCount: 1, sharePercent: 0 },
    ]);
  });

  it("never triggers volumeAlertTriggered when filtering by sessionType while keeping deltaPercent", () => {
    const filteredSpike = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      sessionType: SessionType.intervalos,
      logs: [
        // Previous week (2026-10-26): 10 km total (5 tirada_larga + 2 intervalos + 3 rodaje)
        { performedAt: new Date("2026-10-27T10:00:00.000Z"), completed: true, distanceM: 5000, sessionType: SessionType.tirada_larga },
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 2000, sessionType: SessionType.intervalos },
        { performedAt: new Date("2026-10-29T10:00:00.000Z"), completed: true, distanceM: 3000, sessionType: SessionType.rodaje },
        // Current week (2026-11-02): 9 km total (6 tirada_larga + 3 intervalos) -> intervalos +50%
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 6000, sessionType: SessionType.tirada_larga },
        { performedAt: new Date("2026-11-04T10:00:00.000Z"), completed: true, distanceM: 3000, sessionType: SessionType.intervalos },
      ],
    });

    expect(filteredSpike.volumeTrend).toEqual({
      currentWeekMeters: 3000,
      previousWeekMeters: 2000,
      deltaPercent: 50,
      volumeAlertTriggered: false,
    });
  });

  it("excludes completed:false from volume, completed count, pace, and averageRpe, and ignores non-positive or null distances", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: true,
      logs: [
        // Incomplete with positive distance, duration, and RPE: the app does not allow it
        // (#142), but a direct write to the database still can
        { performedAt: new Date("2026-11-02T08:00:00.000Z"), completed: false, distanceM: 4000, durationS: 1000, rpe: 8 },
        // Completed with null distance and null RPE
        { performedAt: new Date("2026-11-02T12:00:00.000Z"), completed: true, distanceM: null, durationS: 1000, rpe: null },
        // Completed with zero distance
        { performedAt: new Date("2026-11-03T08:00:00.000Z"), completed: true, distanceM: 0, durationS: 600, rpe: 4 },
        // Completed with negative distance (must not subtract volume)
        { performedAt: new Date("2026-11-03T12:00:00.000Z"), completed: true, distanceM: -500, durationS: 300, rpe: null },
        // Completed with valid distance and duration
        { performedAt: new Date("2026-11-04T08:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500, rpe: 6 },
      ],
    });

    // Only the 4 completed logs count in completedSessionsCount; only 5000m counts in volumeMeters
    // RPE of completed logs in current week: 4, 6 -> mean 5 (the 8 of the
    // incomplete log does not count)
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      isCurrentWeek: true,
      volumeMeters: 5000,
      completedSessionsCount: 4,
      averagePaceSecondsPerKm: 300,
      averageRpe: 5,
    });
    expect(result.weeklyFrequency).toBeCloseTo(4 / 6, 10);
  });

  it("returns averageRpe: null for all weeks and summary when includeRpe is false, while still computing pace", () => {
    const result = computeWeeklyEvolution({
      referenceDate,
      timezone,
      includeRpe: false,
      logs: [
        { performedAt: new Date("2026-10-28T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500, rpe: 7 },
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 6000, durationS: 1620, rpe: 8 },
      ],
    });

    expect(result.weeks.every((w) => w.averageRpe === null)).toBe(true);
    expect(result.summary.averageRpe).toBeNull();
    expect(result.summary.averagePaceSecondsPerKm).toBe(284);
    expect(result.currentWeek.averageRpe).toBeNull();
    expect(result.currentWeek.volumeMeters).toBe(6000);
    expect(result.currentWeek.completedSessionsCount).toBe(1);
    expect(result.currentWeek.averagePaceSecondsPerKm).toBe(270);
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

  it("does not alias currentWeek object to weeks[last] and ignores logs with invalid performedAt", () => {
    const result = computeWeeklyEvolution({
      logs: [
        { performedAt: new Date("2026-11-03T10:00:00.000Z"), completed: true, distanceM: 5000, durationS: 1500, rpe: 6 },
        { performedAt: new Date("invalid"), completed: true, distanceM: 9000, durationS: 2000, rpe: 9 },
      ],
      referenceDate,
      timezone,
      includeRpe: true,
    });

    expect(result.currentWeek).not.toBe(result.weeks[5]);
    expect(result.currentWeek).toEqual({
      weekStart: "2026-11-02",
      isCurrentWeek: true,
      volumeMeters: 5000,
      completedSessionsCount: 1,
      averagePaceSecondsPerKm: 300,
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

  it("does not select rpe in the database query when includeRpe is false while still selecting durationS and sessionType", async () => {
    const { db, findMany } = createFakeDb("Europe/Madrid", [
      {
        performedAt: new Date("2026-11-03T10:00:00.000Z"),
        completed: true,
        distanceM: 8000,
        durationS: 2400,
        session: { sessionType: SessionType.rodaje },
      },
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
      durationS: true,
      session: { select: { sessionType: true } },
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
    expect(result.currentWeek.averagePaceSecondsPerKm).toBe(300);
    expect(result.weeks.every((w) => w.averageRpe === null)).toBe(true);
    expect(result.summary.averageRpe).toBeNull();
    expect(result.summary.averagePaceSecondsPerKm).toBe(300);
    expect(result.bySessionType).toEqual([
      { sessionType: SessionType.rodaje, volumeMeters: 8000, completedSessionsCount: 1, sharePercent: 100 },
    ]);
  });

  it("selects rpe and applies sessionType and custom range filters in the database query", async () => {
    const { db, findMany } = createFakeDb("Europe/Madrid", [
      {
        performedAt: new Date("2026-10-14T10:00:00.000Z"),
        completed: true,
        distanceM: 6000,
        durationS: 1500,
        rpe: 7,
        session: { sessionType: SessionType.intervalos },
      },
    ]);

    const result = await getAthleteWeeklyEvolution({
      athleteId,
      orgId,
      referenceDate,
      includeRpe: true,
      range: { mode: "custom", from: "2026-10-12", to: "2026-10-25" },
      sessionType: SessionType.intervalos,
      db,
    });

    expect(findMany).toHaveBeenCalledTimes(1);
    const queryArg = findMany.mock.calls[0][0];
    expect(queryArg.select).toEqual({
      performedAt: true,
      completed: true,
      distanceM: true,
      durationS: true,
      rpe: true,
      session: { select: { sessionType: true } },
    });
    expect(queryArg.where).toEqual({
      athleteId,
      completed: true,
      session: { orgId, sessionType: SessionType.intervalos },
      performedAt: {
        gte: new Date("2026-10-11T22:00:00.000Z"),
        lt: new Date("2026-10-25T23:00:00.000Z"),
      },
    });
    expect(result.weeks).toHaveLength(2);
    expect(result.weeks.every((w) => w.isCurrentWeek === false)).toBe(true);
    expect(result.weeks[0].averageRpe).toBe(7);
    expect(result.weeks[0].averagePaceSecondsPerKm).toBe(250);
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
      expect(result.currentWeek.isCurrentWeek).toBe(true);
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

  it("does not misclassify custom range errors as invalid timezone errors", async () => {
    const { db, findMany } = createFakeDb("Europe/Madrid");

    await expect(
      getAthleteWeeklyEvolution({
        athleteId,
        orgId,
        referenceDate,
        includeRpe: false,
        range: { mode: "custom", from: "2026-11-10", to: "2026-11-01" },
        db,
      }),
    ).rejects.toThrow("Custom range 'from' must not be after 'to'");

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

  it("returns empty weeks for selected range without querying session logs when athleteId is malformed", async () => {
    const { db, findUnique, findMany } = createFakeDb("Europe/Madrid");

    const result = await getAthleteWeeklyEvolution({
      athleteId: "not-a-uuid",
      orgId,
      referenceDate,
      includeRpe: true,
      range: { mode: "preset", weeks: 4 },
      db,
    });

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    expect(result.weeks).toHaveLength(4);
    expect(result.weeklyFrequency).toBe(0);
    expect(result.currentWeek.volumeMeters).toBe(0);
    expect(result.currentWeek.averageRpe).toBeNull();
  });
});
