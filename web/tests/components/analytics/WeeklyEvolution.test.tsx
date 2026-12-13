import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hasEvolutionActivity } from "@/components/analytics/AthleteDashboardView";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import type { WeeklyEvolution, WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

const sampleWeeks: WeeklyEvolutionPoint[] = [
  { weekStart: "2026-09-28", volumeMeters: 10000, completedSessionsCount: 2, averageRpe: 5.5 },
  { weekStart: "2026-10-05", volumeMeters: 15200, completedSessionsCount: 3, averageRpe: 6.4 },
  { weekStart: "2026-10-12", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-10-19", volumeMeters: 20000, completedSessionsCount: 4, averageRpe: 7.2 },
  { weekStart: "2026-10-26", volumeMeters: 12000, completedSessionsCount: 2, averageRpe: 6.0 },
  { weekStart: "2026-11-02", volumeMeters: 18500, completedSessionsCount: 1, averageRpe: 8.6 },
];

const zeroWeeks: WeeklyEvolutionPoint[] = [
  { weekStart: "2026-09-28", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-10-05", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-10-12", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-10-19", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-10-26", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
  { weekStart: "2026-11-02", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
];

describe("WeeklyVolumeChart", () => {
  it("renders 6 weeks with km values, scale max, and accessible bar labels", () => {
    render(<WeeklyVolumeChart weeks={sampleWeeks} volumeAlertTriggered={false} />);

    expect(
      screen.getByRole("region", { name: "Evolución de volumen (6 semanas)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("20 km")).toBeInTheDocument();

    const bars = screen.getAllByRole("img");
    expect(bars).toHaveLength(6);

    expect(bars[0]).toHaveAccessibleName("Semana 28 sept – 4 oct: 10 km, 2 sesiones completadas");
    expect(bars[0]).toHaveStyle({ height: "50%" });
    expect(bars[1]).toHaveAccessibleName("Semana 5 oct – 11 oct: 15,2 km, 3 sesiones completadas");
    expect(bars[2]).toHaveAccessibleName("Semana 12 oct – 18 oct: 0 km, 0 sesiones completadas");
    expect(bars[3]).toHaveStyle({ height: "100%" });
    expect(bars[5]).toHaveAccessibleName("Semana 2 nov – 8 nov: 18,5 km, 1 sesión completada");

    expect(screen.getByText("15,2")).toBeInTheDocument();
    expect(screen.getByText("18,5")).toBeInTheDocument();
    expect(screen.getByText("2 nov")).toBeInTheDocument();
    expect(screen.getByText("Actual")).toBeInTheDocument();
  });

  it("handles all-zero weeks cleanly without NaN and renders baseline bars", () => {
    const { container } = render(
      <WeeklyVolumeChart weeks={zeroWeeks} volumeAlertTriggered={false} />,
    );

    expect(container.textContent).not.toContain("NaN");
    expect(screen.queryByText(/km$/)).not.toBeInTheDocument();

    const bars = screen.getAllByRole("img");
    expect(bars).toHaveLength(6);
    for (const bar of bars) {
      expect(bar).toHaveClass("h-1", "bg-surface-overlay");
    }
  });

  it("highlights current week with volt when volumeAlertTriggered is false", () => {
    render(<WeeklyVolumeChart weeks={sampleWeeks} volumeAlertTriggered={false} />);

    expect(screen.getByText("Semanas anteriores")).toBeInTheDocument();
    expect(screen.getByText("Semana actual")).toBeInTheDocument();
    expect(screen.queryByText("Volume Alert (>10%)")).not.toBeInTheDocument();

    const bars = screen.getAllByRole("img");
    expect(bars[4]).toHaveClass("bg-session-rodaje/80");
    expect(bars[5]).toHaveClass("bg-volt");
    expect(screen.getByText("Actual")).toHaveClass("text-volt");
  });

  it("highlights current week with volume-alert token when volumeAlertTriggered is true", () => {
    render(<WeeklyVolumeChart weeks={sampleWeeks} volumeAlertTriggered={true} />);

    expect(screen.getByText("Volume Alert (>10%)")).toBeInTheDocument();
    expect(screen.queryByText("Semana actual")).not.toBeInTheDocument();

    const bars = screen.getAllByRole("img");
    expect(bars[5]).toHaveClass("bg-volume-alert");
    expect(screen.getByText("Actual")).toHaveClass("text-volume-alert");
  });
});

describe("WeeklyEvolutionTable", () => {
  it("renders 6 chronological rows, highlights week 6 with Actual badge, and shows RPE when consent is granted", () => {
    render(<WeeklyEvolutionTable weeks={sampleWeeks} hasHealthConsent={true} />);

    expect(screen.getByRole("region", { name: "Detalle semanal" })).toBeInTheDocument();

    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Semana",
      "Volumen",
      "Sesiones",
      "RPE medio",
    ]);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);

    expect(within(rows[0]).getByText("28 sept – 4 oct")).toBeInTheDocument();
    expect(within(rows[0]).getByText("10 km")).toBeInTheDocument();
    expect(within(rows[0]).getByText("2")).toBeInTheDocument();
    expect(within(rows[0]).getByLabelText("RPE 6")).toBeInTheDocument();
    expect(within(rows[0]).getByText("5,5")).toBeInTheDocument();
    expect(rows[0]).not.toHaveClass("bg-surface-overlay/50");
    expect(within(rows[0]).queryByText("Actual")).not.toBeInTheDocument();

    expect(within(rows[2]).getByText("12 oct – 18 oct")).toBeInTheDocument();
    expect(within(rows[2]).getByText("—")).toBeInTheDocument();

    expect(rows[5]).toHaveClass("bg-surface-overlay/50");
    expect(within(rows[5]).getByText("2 nov – 8 nov")).toBeInTheDocument();
    expect(within(rows[5]).getByText("Actual")).toBeInTheDocument();
    expect(within(rows[5]).getByText("18,5 km")).toBeInTheDocument();
    expect(within(rows[5]).getByText("1")).toBeInTheDocument();
    expect(within(rows[5]).getByLabelText("RPE 9")).toBeInTheDocument();
    expect(within(rows[5]).getByText("8,6")).toBeInTheDocument();
  });

  it("omits RPE medio column and all RPE values when hasHealthConsent is false", () => {
    render(<WeeklyEvolutionTable weeks={sampleWeeks} hasHealthConsent={false} />);

    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["Semana", "Volumen", "Sesiones"]);
    expect(screen.queryByText("RPE medio")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^RPE /)).not.toBeInTheDocument();
    expect(screen.queryByText("5,5")).not.toBeInTheDocument();
    expect(screen.queryByText("8,6")).not.toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });
});

describe("hasEvolutionActivity", () => {
  function makeEvolution(weeks: WeeklyEvolutionPoint[]): WeeklyEvolution {
    return {
      weeks,
      currentWeek: weeks[weeks.length - 1],
      weeklyFrequency: 0,
      volumeTrend: {
        currentWeekMeters: weeks[weeks.length - 1].volumeMeters,
        previousWeekMeters: weeks[weeks.length - 2].volumeMeters,
        deltaPercent: null,
        volumeAlertTriggered: false,
      },
    };
  }

  it("returns false when all weeks have zero sessions, zero volume, and null RPE", () => {
    expect(hasEvolutionActivity(makeEvolution(zeroWeeks))).toBe(false);
  });

  it("returns true when any week has sessions, volume, or RPE", () => {
    const withSession = zeroWeeks.map((w, idx) =>
      idx === 2 ? { ...w, completedSessionsCount: 1 } : w,
    );
    const withVolume = zeroWeeks.map((w, idx) =>
      idx === 3 ? { ...w, volumeMeters: 5000 } : w,
    );
    const withRpe = zeroWeeks.map((w, idx) => (idx === 5 ? { ...w, averageRpe: 6 } : w));

    expect(hasEvolutionActivity(makeEvolution(withSession))).toBe(true);
    expect(hasEvolutionActivity(makeEvolution(withVolume))).toBe(true);
    expect(hasEvolutionActivity(makeEvolution(withRpe))).toBe(true);
  });
});
