import { describe, expect, it } from "vitest";
import {
  inferInitialAutoField,
  recomputeSessionMetrics,
  type SessionMetricsState,
} from "@/components/training/auto-metrics";

const EMPTY_STATE: SessionMetricsState = {
  distanceKm: "",
  pace: "",
  duration: "",
  autoField: null,
};

describe("recomputeSessionMetrics", () => {
  it("calculates duration automatically when distance and pace are filled", () => {
    const step1 = recomputeSessionMetrics(EMPTY_STATE, "distanceKm", "10");
    expect(step1).toEqual({
      distanceKm: "10",
      pace: "",
      duration: "",
      autoField: null,
    });

    const step2 = recomputeSessionMetrics(step1, "pace", "4:30");
    expect(step2).toEqual({
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "duration",
    });
  });

  it("recomputes the auto field when another field changes while still marked automatic", () => {
    const initial: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "duration",
    };

    const updated = recomputeSessionMetrics(initial, "pace", "5:00");
    expect(updated).toEqual({
      distanceKm: "10",
      pace: "5:00",
      duration: "50:00",
      autoField: "duration",
    });
  });

  it("calculates pace automatically when distance and duration are filled", () => {
    const step1 = recomputeSessionMetrics(EMPTY_STATE, "distanceKm", "10");
    const step2 = recomputeSessionMetrics(step1, "duration", "45:00");

    expect(step2).toEqual({
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "pace",
    });
  });

  it("calculates distance automatically when duration and pace are filled", () => {
    const step1 = recomputeSessionMetrics(EMPTY_STATE, "duration", "47:15");
    const step2 = recomputeSessionMetrics(step1, "pace", "4:30");

    expect(step2).toEqual({
      distanceKm: "10.5",
      pace: "4:30",
      duration: "47:15",
      autoField: "distanceKm",
    });
  });

  it("recomputes the paired field when all three fields have values", () => {
    const loadedSession: SessionMetricsState = {
      distanceKm: "10",
      pace: "6:00",
      duration: "1:00:00",
      autoField: "duration",
    };

    // Editar duración mantiene la distancia y recalcula el ritmo
    const editedDuration = recomputeSessionMetrics(loadedSession, "duration", "2:00:00");
    expect(editedDuration).toEqual({
      distanceKm: "10",
      pace: "12:00",
      duration: "2:00:00",
      autoField: "pace",
    });

    // Desde ahí, editar distancia sigue manteniendo pace como autoField
    const editedDistance = recomputeSessionMetrics(editedDuration, "distanceKm", "20");
    expect(editedDistance).toEqual({
      distanceKm: "20",
      pace: "6:00",
      duration: "2:00:00",
      autoField: "pace",
    });

    // Editar ritmo (cuando es autoField o con autoField null) recalcula duración
    const editedPace = recomputeSessionMetrics(editedDistance, "pace", "5:00");
    expect(editedPace).toEqual({
      distanceKm: "20",
      pace: "5:00",
      duration: "01:40:00",
      autoField: "duration",
    });

    const manualAll: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "40:00",
      autoField: null,
    };
    expect(recomputeSessionMetrics(manualAll, "pace", "5:00")).toEqual({
      distanceKm: "10",
      pace: "5:00",
      duration: "50:00",
      autoField: "duration",
    });
  });

  it("allows clearing a field when all three are filled without immediately refilling it", () => {
    const autoDuration: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "duration",
    };

    const cleared = recomputeSessionMetrics(autoDuration, "duration", "");
    expect(cleared).toEqual({
      distanceKm: "10",
      pace: "4:30",
      duration: "",
      autoField: null,
    });
  });

  it("ignores partial or invalid inputs without breaking state or overwriting", () => {
    const step1: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:",
      duration: "",
      autoField: null,
    };

    const stillPartial = recomputeSessionMetrics(step1, "pace", "4:");
    expect(stillPartial).toEqual({
      distanceKm: "10",
      pace: "4:",
      duration: "",
      autoField: null,
    });
  });

  it("clears the previous auto field if one of the input fields is cleared", () => {
    const autoDuration: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "duration",
    };

    const cleared = recomputeSessionMetrics(autoDuration, "pace", "");
    expect(cleared).toEqual({
      distanceKm: "10",
      pace: "",
      duration: "",
      autoField: null,
    });
  });

  it("clears a stale auto field if recomputation falls out of range without touching manual values", () => {
    const autoDuration: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: "duration",
    };

    const overflowed = recomputeSessionMetrics(autoDuration, "distanceKm", "10000");
    expect(overflowed).toEqual({
      distanceKm: "10000",
      pace: "4:30",
      duration: "",
      autoField: null,
    });

    const manualDuration: SessionMetricsState = {
      distanceKm: "10",
      pace: "4:30",
      duration: "45:00",
      autoField: null,
    };

    const preserved = recomputeSessionMetrics(manualDuration, "distanceKm", "10000");
    expect(preserved).toEqual({
      distanceKm: "10000",
      pace: "4:30",
      duration: "45:00",
      autoField: null,
    });
  });
});

describe("inferInitialAutoField", () => {
  it("marks duration when all three metrics match exactly", () => {
    expect(inferInitialAutoField(10000, 300, 3000)).toBe("duration");
  });

  it("marks duration when the saved pace has rounding relative to distance and duration", () => {
    // 10 km en 47:23 (2843 s) -> ritmo promedio 284 s/km (4:44)
    expect(inferInitialAutoField(10000, 284, 2843)).toBe("duration");
  });

  it("returns null when any metric is missing or inconsistent", () => {
    expect(inferInitialAutoField(10000, 300, null)).toBeNull();
    expect(inferInitialAutoField(10000, 300, undefined)).toBeNull();
    expect(inferInitialAutoField(10000, 300, 2400)).toBeNull();
  });
});
