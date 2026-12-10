import { describe, expect, it } from "vitest";
import {
  formatAverageRpe,
  formatDeltaPercent,
  formatVolumeKm,
  formatVolumeKmNumber,
  formatWeeklyFrequency,
  formatWeekRangeLabel,
  formatWeekShortLabel,
  hasEvolutionActivity,
  toRpeBadgeValue,
} from "@/components/analytics/format";
import type { WeeklyEvolution, WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

function makePoint(overrides: Partial<WeeklyEvolutionPoint> = {}): WeeklyEvolutionPoint {
  return {
    weekStart: "2026-11-02",
    volumeMeters: 0,
    completedSessionsCount: 0,
    averageRpe: null,
    ...overrides,
  };
}

function makeEvolution(weeks: WeeklyEvolutionPoint[]): WeeklyEvolution {
  const currentWeek = weeks[weeks.length - 1];
  return {
    weeks,
    currentWeek,
    weeklyFrequency: 0,
    volumeTrend: {
      currentWeekMeters: currentWeek.volumeMeters,
      previousWeekMeters: weeks[weeks.length - 2].volumeMeters,
      deltaPercent: null,
      volumeAlertTriggered: false,
    },
  };
}

describe("analytics format helpers", () => {
  describe("formatVolumeKmNumber", () => {
    it("formats 0 meters as 0 without throwing", () => {
      expect(formatVolumeKmNumber(0)).toBe("0");
    });

    it("clamps negative meters to 0", () => {
      expect(formatVolumeKmNumber(-500)).toBe("0");
    });

    it("formats whole and decimal kilometers in es-ES with max 1 fraction digit", () => {
      expect(formatVolumeKmNumber(12000)).toBe("12");
      expect(formatVolumeKmNumber(12500)).toBe("12,5");
      expect(formatVolumeKmNumber(12340)).toBe("12,3");
      expect(formatVolumeKmNumber(12350)).toBe("12,4");
    });
  });

  describe("formatVolumeKm", () => {
    it("appends km unit", () => {
      expect(formatVolumeKm(0)).toBe("0 km");
      expect(formatVolumeKm(15200)).toBe("15,2 km");
    });
  });

  describe("formatDeltaPercent", () => {
    it("returns em dash when deltaPercent is null", () => {
      expect(formatDeltaPercent(null)).toBe("—");
      expect(formatDeltaPercent(null, true)).toBe("—");
    });

    it("formats 0 and -0 as 0%", () => {
      expect(formatDeltaPercent(0)).toBe("0%");
      expect(formatDeltaPercent(-0)).toBe("0%");
    });

    it("formats positive and negative deltas with sign and es-ES decimal separator", () => {
      expect(formatDeltaPercent(12)).toBe("+12%");
      expect(formatDeltaPercent(12.5)).toBe("+12,5%");
      expect(formatDeltaPercent(-8.5)).toBe("-8,5%");
      expect(formatDeltaPercent(-10)).toBe("-10%");
    });

    it("rounds up to at least +10,1% when Volume Alert is triggered between 10 and 11", () => {
      expect(formatDeltaPercent(10.01, true)).toBe("+10,1%");
      expect(formatDeltaPercent(10.04, true)).toBe("+10,1%");
      expect(formatDeltaPercent(10.99, true)).toBe("+11%");
    });

    it("does not round up when Volume Alert is not triggered", () => {
      expect(formatDeltaPercent(10.01)).toBe("+10%");
      expect(formatDeltaPercent(10.01, false)).toBe("+10%");
      expect(formatDeltaPercent(12.5, true)).toBe("+12,5%");
    });
  });

  describe("formatWeeklyFrequency", () => {
    it("formats non-negative frequency in es-ES with max 1 decimal", () => {
      expect(formatWeeklyFrequency(0)).toBe("0");
      expect(formatWeeklyFrequency(-1)).toBe("0");
      expect(formatWeeklyFrequency(3)).toBe("3");
      expect(formatWeeklyFrequency(3.5)).toBe("3,5");
      expect(formatWeeklyFrequency(2.333)).toBe("2,3");
    });
  });

  describe("formatAverageRpe", () => {
    it("formats average RPE in es-ES with max 1 decimal", () => {
      expect(formatAverageRpe(7)).toBe("7");
      expect(formatAverageRpe(6.833)).toBe("6,8");
      expect(formatAverageRpe(6.86)).toBe("6,9");
    });
  });

  describe("toRpeBadgeValue", () => {
    it("rounds and clamps to the 1..10 RpeValue scale", () => {
      expect(toRpeBadgeValue(0)).toBe(1);
      expect(toRpeBadgeValue(-3)).toBe(1);
      expect(toRpeBadgeValue(0.4)).toBe(1);
      expect(toRpeBadgeValue(6.4)).toBe(6);
      expect(toRpeBadgeValue(6.5)).toBe(7);
      expect(toRpeBadgeValue(10.6)).toBe(10);
      expect(toRpeBadgeValue(15)).toBe(10);
    });
  });

  describe("formatWeekShortLabel", () => {
    it("formats YYYY-MM-DD in UTC using es-ES day and short month", () => {
      expect(formatWeekShortLabel("2026-11-02")).toBe("2 nov");
      expect(formatWeekShortLabel("2026-01-05")).toBe("5 ene");
    });
  });

  describe("formatWeekRangeLabel", () => {
    it("formats Monday through Sunday (6 days later) with en-dash", () => {
      expect(formatWeekRangeLabel("2026-11-02")).toBe("2 nov – 8 nov");
      expect(formatWeekRangeLabel("2026-11-30")).toBe("30 nov – 6 dic");
      expect(formatWeekRangeLabel("2025-12-29")).toBe("29 dic – 4 ene");
    });
  });

  describe("hasEvolutionActivity", () => {
    it("returns false when all weeks have zero sessions, zero volume, and null RPE", () => {
      const empty = makeEvolution([
        makePoint({ weekStart: "2026-09-28" }),
        makePoint({ weekStart: "2026-10-05" }),
        makePoint({ weekStart: "2026-10-12" }),
        makePoint({ weekStart: "2026-10-19" }),
        makePoint({ weekStart: "2026-10-26" }),
        makePoint({ weekStart: "2026-11-02" }),
      ]);

      expect(hasEvolutionActivity(empty)).toBe(false);
    });

    it("returns true when any week has completedSessionsCount > 0", () => {
      const evolution = makeEvolution([
        makePoint(),
        makePoint(),
        makePoint({ completedSessionsCount: 1 }),
        makePoint(),
        makePoint(),
        makePoint(),
      ]);

      expect(hasEvolutionActivity(evolution)).toBe(true);
    });

    it("returns true when any week has volumeMeters > 0", () => {
      const evolution = makeEvolution([
        makePoint(),
        makePoint(),
        makePoint(),
        makePoint({ volumeMeters: 5000 }),
        makePoint(),
        makePoint(),
      ]);

      expect(hasEvolutionActivity(evolution)).toBe(true);
    });

    it("returns true when any week has non-null averageRpe", () => {
      const evolution = makeEvolution([
        makePoint(),
        makePoint(),
        makePoint(),
        makePoint(),
        makePoint(),
        makePoint({ averageRpe: 6 }),
      ]);

      expect(hasEvolutionActivity(evolution)).toBe(true);
    });
  });
});
