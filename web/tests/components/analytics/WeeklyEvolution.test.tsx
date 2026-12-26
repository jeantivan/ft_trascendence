import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasEvolutionActivity } from "@/components/analytics/format";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import {
  WeeklyVolumeChart,
  type WeeklyVolumeChartDatum,
  WeeklyVolumeTooltip,
} from "@/components/analytics/WeeklyVolumeChart";
import type { WeeklyEvolution, WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

const sampleWeeks: WeeklyEvolutionPoint[] = [
  {
    weekStart: "2026-09-28",
    isCurrentWeek: false,
    volumeMeters: 10000,
    completedSessionsCount: 2,
    averagePaceSecondsPerKm: 310,
    averageRpe: 5.5,
  },
  {
    weekStart: "2026-10-05",
    isCurrentWeek: false,
    volumeMeters: 15200,
    completedSessionsCount: 3,
    averagePaceSecondsPerKm: 295,
    averageRpe: 6.4,
  },
  {
    weekStart: "2026-10-12",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-10-19",
    isCurrentWeek: false,
    volumeMeters: 20000,
    completedSessionsCount: 4,
    averagePaceSecondsPerKm: 285,
    averageRpe: 7.2,
  },
  {
    weekStart: "2026-10-26",
    isCurrentWeek: false,
    volumeMeters: 12000,
    completedSessionsCount: 2,
    averagePaceSecondsPerKm: 300,
    averageRpe: 6.0,
  },
  {
    weekStart: "2026-11-02",
    isCurrentWeek: true,
    volumeMeters: 18500,
    completedSessionsCount: 1,
    averagePaceSecondsPerKm: 270,
    averageRpe: 8.6,
  },
];

const zeroWeeks: WeeklyEvolutionPoint[] = [
  {
    weekStart: "2026-09-28",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-10-05",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-10-12",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-10-19",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-10-26",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  {
    weekStart: "2026-11-02",
    isCurrentWeek: true,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
];

describe("WeeklyVolumeChart", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(256);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Recharts BarChart with 6 weeks, SSR figcaption, token legend, and zero console warnings", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { container } = render(
        <WeeklyVolumeChart
          weeks={sampleWeeks}
          volumeAlertTriggered={false}
          hasHealthConsent={true}
        />,
      );

      expect(
        screen.getByRole("region", { name: "Evolución de volumen (6 semanas)" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Semanas anteriores")).toBeInTheDocument();
      expect(screen.getByText("Semana actual")).toBeInTheDocument();
      expect(screen.queryByText("Volume Alert (>10%)")).not.toBeInTheDocument();

      const figcaption = container.querySelector("figcaption");
      expect(figcaption).toHaveTextContent("28 sept – 4 oct: 10 km, 2 sesiones");
      expect(figcaption).toHaveTextContent("2 nov – 8 nov: 18,5 km, 1 sesión");
      expect(figcaption).not.toHaveTextContent("1 sesiones");
      expect(figcaption).toHaveTextContent("RPE 8,6");

      const svg = container.querySelector("svg.recharts-surface");
      expect(svg).not.toBeNull();
      const barPaths = container.querySelectorAll(".recharts-bar-rectangle path");
      expect(barPaths.length).toBeGreaterThanOrEqual(5);
      const fills = Array.from(barPaths).map((path) => path.getAttribute("fill"));
      expect(fills).toContain("var(--color-session-rodaje)");
      expect(fills).toContain("var(--color-volt)");

      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("omits RPE from SSR figcaption when hasHealthConsent is false", () => {
    const { container } = render(
      <WeeklyVolumeChart
        weeks={sampleWeeks}
        volumeAlertTriggered={false}
        hasHealthConsent={false}
      />,
    );

    const figcaption = container.querySelector("figcaption");
    expect(figcaption).not.toHaveTextContent(/RPE/i);
    expect(figcaption).not.toHaveTextContent("8,6");
  });

  it("highlights last week with volume-alert token when volumeAlertTriggered is true", () => {
    const { container } = render(
      <WeeklyVolumeChart weeks={sampleWeeks} volumeAlertTriggered={true} />,
    );

    expect(screen.getByText("Volume Alert (>10%)")).toBeInTheDocument();
    expect(screen.queryByText("Semana actual")).not.toBeInTheDocument();

    const barPaths = container.querySelectorAll(".recharts-bar-rectangle path");
    const fills = Array.from(barPaths).map((path) => path.getAttribute("fill"));
    expect(fills).toContain("var(--color-volume-alert)");
    expect(fills).not.toContain("var(--color-volt)");
  });

  it("adapts heading dynamically for 12 weeks and custom ranges, and handles all-zero weeks cleanly", () => {
    const { container, rerender } = render(
      <WeeklyVolumeChart
        weeks={zeroWeeks}
        volumeAlertTriggered={false}
        filters={{ mode: "preset", weeks: 12 }}
      />,
    );

    expect(container.textContent).not.toContain("NaN");
    expect(
      screen.getByRole("heading", { name: "Evolución de volumen (12 semanas)" }),
    ).toBeInTheDocument();

    rerender(
      <WeeklyVolumeChart
        weeks={sampleWeeks}
        volumeAlertTriggered={false}
        filters={{ mode: "custom", from: "2026-09-28", to: "2026-11-08" }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Evolución de volumen (28 sept – 8 nov)" }),
    ).toBeInTheDocument();
  });

  it("scrolls horizontal overflow container to the most recent week on mount", () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);

    const { container } = render(
      <WeeklyVolumeChart
        weeks={[...sampleWeeks, ...sampleWeeks]}
        volumeAlertTriggered={false}
        filters={{ mode: "preset", weeks: 12 }}
      />,
    );

    const scrollContainer = container.querySelector(".overflow-x-auto");
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.scrollLeft).toBe(360);
  });

  it("renders WeeklyVolumeTooltip with DESIGN.md surface tokens and strictly gates RPE by consent", () => {
    const datum: WeeklyVolumeChartDatum = {
      weekStart: "2026-11-02",
      label: "2 nov",
      rangeLabel: "2 nov – 8 nov",
      volumeKm: 18.5,
      volumeMeters: 18500,
      completedSessionsCount: 3,
      averagePaceSecondsPerKm: 270,
      averageRpe: 8.6,
      isCurrentWeek: true,
      fill: "var(--color-volt)",
    };

    const { rerender } = render(
      <WeeklyVolumeTooltip
        active={true}
        payload={[{ payload: datum }]}
        hasHealthConsent={true}
      />,
    );

    expect(screen.getByText("2 nov – 8 nov")).toBeInTheDocument();
    expect(screen.getByText("18,5 km")).toBeInTheDocument();
    expect(screen.getByText("3 sesiones completadas")).toBeInTheDocument();
    expect(screen.getByText("4:30 /km")).toBeInTheDocument();
    expect(screen.getByText("8,6 / 10")).toBeInTheDocument();

    rerender(
      <WeeklyVolumeTooltip
        active={true}
        payload={[{ payload: datum }]}
        hasHealthConsent={false}
      />,
    );

    expect(screen.getByText("4:30 /km")).toBeInTheDocument();
    expect(screen.queryByText(/RPE/i)).not.toBeInTheDocument();
    expect(screen.queryByText("8,6 / 10")).not.toBeInTheDocument();
  });
});

describe("WeeklyEvolutionTable", () => {
  it("renders most recent week first with Ritmo medio, highlights isCurrentWeek with Actual badge, and shows RPE when consent is granted", () => {
    const originalOrder = sampleWeeks.map((w) => w.weekStart);
    render(<WeeklyEvolutionTable weeks={sampleWeeks} hasHealthConsent={true} />);

    expect(screen.getByRole("region", { name: "Detalle semanal" })).toBeInTheDocument();
    expect(screen.getByText("Más reciente primero")).toBeInTheDocument();

    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Semana",
      "Volumen",
      "Sesiones",
      "Ritmo medio",
      "RPE medio",
    ]);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);

    expect(rows[0]).toHaveClass("bg-surface-overlay/50");
    expect(within(rows[0]).getByText("2 nov – 8 nov")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Actual")).toBeInTheDocument();
    expect(within(rows[0]).getByText("18,5 km")).toBeInTheDocument();
    expect(within(rows[0]).getByText("1")).toBeInTheDocument();
    expect(within(rows[0]).getByText("4:30 /km")).toBeInTheDocument();
    expect(within(rows[0]).getByLabelText("RPE 9")).toBeInTheDocument();
    expect(within(rows[0]).getByText("8,6")).toBeInTheDocument();

    expect(within(rows[3]).getByText("12 oct – 18 oct")).toBeInTheDocument();
    expect(within(rows[3]).getAllByText("—")).toHaveLength(2);

    expect(within(rows[5]).getByText("28 sept – 4 oct")).toBeInTheDocument();
    expect(within(rows[5]).getByText("10 km")).toBeInTheDocument();
    expect(within(rows[5]).getByText("2")).toBeInTheDocument();
    expect(within(rows[5]).getByText("5:10 /km")).toBeInTheDocument();
    expect(within(rows[5]).getByLabelText("RPE 6")).toBeInTheDocument();
    expect(within(rows[5]).getByText("5,5")).toBeInTheDocument();
    expect(rows[5]).not.toHaveClass("bg-surface-overlay/50");
    expect(within(rows[5]).queryByText("Actual")).not.toBeInTheDocument();

    expect(sampleWeeks.map((w) => w.weekStart)).toEqual(originalOrder);
  });

  it("does not label historical weeks as Actual when isCurrentWeek is false", () => {
    const historicalWeeks = sampleWeeks.map((w) => ({ ...w, isCurrentWeek: false }));
    render(<WeeklyEvolutionTable weeks={historicalWeeks} hasHealthConsent={false} />);

    expect(screen.queryByText("Actual")).not.toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    for (const row of rows) {
      expect(row).not.toHaveClass("bg-surface-overlay/50");
    }
  });

  it("omits RPE medio column and all RPE values when hasHealthConsent is false while keeping Ritmo medio", () => {
    render(<WeeklyEvolutionTable weeks={sampleWeeks} hasHealthConsent={false} />);

    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Semana",
      "Volumen",
      "Sesiones",
      "Ritmo medio",
    ]);
    expect(screen.queryByText("RPE medio")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^RPE /)).not.toBeInTheDocument();
    expect(screen.queryByText("5,5")).not.toBeInTheDocument();
    expect(screen.queryByText("8,6")).not.toBeInTheDocument();
    expect(screen.getByText("5:10 /km")).toBeInTheDocument();
    expect(screen.getByText("4:30 /km")).toBeInTheDocument();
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
      summary: {
        totalVolumeMeters: 0,
        totalCompletedSessions: 0,
        averagePaceSecondsPerKm: null,
        averageRpe: null,
      },
      bySessionType: [],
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
