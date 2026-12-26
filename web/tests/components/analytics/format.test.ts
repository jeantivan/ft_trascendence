import { describe, expect, it } from "vitest";
import {
  formatAnalyticsPeriodLabel,
  formatAverageRpe,
  formatDeltaPercent,
  formatPaceAxisTick,
  formatPaceOrDash,
  formatVolumeChartHeading,
  formatVolumeKm,
  formatVolumeKmNumber,
  formatWeeklyFrequency,
  formatWeekRangeLabel,
  formatWeekShortLabel,
  toRpeBadgeValue,
} from "@/components/analytics/format";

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

    it("formats 0, -0, and tiny deltas that round to 0 as 0% without sign", () => {
      expect(formatDeltaPercent(0)).toBe("0%");
      expect(formatDeltaPercent(-0)).toBe("0%");
      expect(formatDeltaPercent(0.04)).toBe("0%");
      expect(formatDeltaPercent(-0.04)).toBe("0%");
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

  describe("formatPaceOrDash", () => {
    it("returns em dash when pace is null or out of display bounds", () => {
      expect(formatPaceOrDash(null)).toBe("—");
      expect(formatPaceOrDash(0)).toBe("—");
      expect(formatPaceOrDash(-10)).toBe("—");
      expect(formatPaceOrDash(6000)).toBe("—");
      expect(formatPaceOrDash(Number.NaN)).toBe("—");
    });

    it("formats valid pace in seconds/km as m:ss /km", () => {
      expect(formatPaceOrDash(300)).toBe("5:00 /km");
      expect(formatPaceOrDash(275)).toBe("4:35 /km");
      expect(formatPaceOrDash(275.4)).toBe("4:35 /km");
    });
  });

  describe("formatPaceAxisTick", () => {
    it("returns empty string for out-of-range or non-finite Recharts auto-ticks", () => {
      expect(formatPaceAxisTick(0)).toBe("");
      expect(formatPaceAxisTick(0.4)).toBe("");
      expect(formatPaceAxisTick(-5)).toBe("");
      expect(formatPaceAxisTick(6000)).toBe("");
      expect(formatPaceAxisTick(Number.NaN)).toBe("");
    });

    it("rounds floating auto-ticks and formats as m:ss /km", () => {
      expect(formatPaceAxisTick(299.6)).toBe("5:00 /km");
      expect(formatPaceAxisTick(275)).toBe("4:35 /km");
    });
  });

  describe("formatAnalyticsPeriodLabel", () => {
    it("formats preset and custom period labels aligned to full club weeks", () => {
      expect(formatAnalyticsPeriodLabel({ mode: "preset", weeks: 6 })).toBe("Últimas 6 semanas");
      expect(formatAnalyticsPeriodLabel({ mode: "preset", weeks: 12 })).toBe("Últimas 12 semanas");
      expect(
        formatAnalyticsPeriodLabel({
          mode: "custom",
          from: "2026-10-05",
          to: "2026-11-08",
        }),
      ).toBe("5 oct – 8 nov");
      expect(
        formatAnalyticsPeriodLabel({
          mode: "custom",
          from: "2026-12-16",
          to: "2026-12-16",
        }),
      ).toBe("14 dic – 20 dic");
    });
  });

  describe("formatVolumeChartHeading", () => {
    it("keeps 6-week default heading and adapts for presets, singular week, and custom ranges", () => {
      expect(formatVolumeChartHeading(6)).toBe("Evolución de volumen (6 semanas)");
      expect(formatVolumeChartHeading(1)).toBe("Evolución de volumen (1 semana)");
      expect(formatVolumeChartHeading(12, { mode: "preset", weeks: 12 })).toBe(
        "Evolución de volumen (12 semanas)",
      );
      expect(
        formatVolumeChartHeading(5, {
          mode: "custom",
          from: "2026-10-05",
          to: "2026-11-08",
        }),
      ).toBe("Evolución de volumen (5 oct – 8 nov)");
      expect(
        formatVolumeChartHeading(1, {
          mode: "custom",
          from: "2026-12-16",
          to: "2026-12-16",
        }),
      ).toBe("Evolución de volumen (14 dic – 20 dic)");
    });
  });
});
