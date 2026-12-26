import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WeeklyPaceRpeChart,
  type WeeklyPaceRpeDatum,
  WeeklyPaceRpeTooltip,
} from "@/components/analytics/WeeklyPaceRpeChart";
import type { WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

const sampleWeeks: WeeklyEvolutionPoint[] = [
  {
    weekStart: "2026-10-19",
    isCurrentWeek: false,
    volumeMeters: 18000,
    completedSessionsCount: 2,
    averagePaceSecondsPerKm: 310,
    averageRpe: 5.5,
  },
  {
    weekStart: "2026-10-26",
    isCurrentWeek: false,
    volumeMeters: 21000,
    completedSessionsCount: 3,
    averagePaceSecondsPerKm: 295,
    averageRpe: 6.4,
  },
  {
    weekStart: "2026-11-02",
    isCurrentWeek: true,
    volumeMeters: 24000,
    completedSessionsCount: 4,
    averagePaceSecondsPerKm: 280,
    averageRpe: 7.8,
  },
];

describe("WeeklyPaceRpeChart", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(256);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders pace and RPE series, toggle controls, and SSR figcaption with zero console warnings when hasHealthConsent is true", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { container } = render(
        <WeeklyPaceRpeChart weeks={sampleWeeks} hasHealthConsent={true} />,
      );

      expect(
        screen.getByRole("region", { name: "Ritmo medio y RPE semanal" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Ritmo medio (min/km)")).toBeInTheDocument();
      expect(screen.getByText("RPE medio (1–10)")).toBeInTheDocument();

      const bothTab = screen.getByRole("tab", { name: "Ambos" });
      const paceTab = screen.getByRole("tab", { name: "Ritmo" });
      const rpeTab = screen.getByRole("tab", { name: "RPE" });

      expect(bothTab).toHaveAttribute("aria-selected", "true");
      expect(paceTab).toHaveAttribute("aria-selected", "false");
      expect(rpeTab).toHaveAttribute("aria-selected", "false");

      for (const tab of [bothTab, paceTab, rpeTab]) {
        const panelId = tab.getAttribute("aria-controls");
        expect(panelId).toBeTruthy();
        const panel = panelId ? document.getElementById(panelId) : null;
        expect(panel).not.toBeNull();
        expect(panel).toHaveAttribute("role", "tabpanel");
      }

      expect(container.querySelector("svg.recharts-surface")).not.toBeNull();
      expect(container.querySelectorAll(".recharts-line")).toHaveLength(2);

      const figcaption = container.querySelector("figcaption");
      expect(figcaption).toHaveTextContent("ritmo 5:10 /km, RPE 5,5");
      expect(figcaption).toHaveTextContent("ritmo 4:40 /km, RPE 7,8");

      fireEvent.click(paceTab);
      expect(paceTab).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText("Ritmo medio (min/km)")).toBeInTheDocument();
      expect(screen.queryByText("RPE medio (1–10)")).not.toBeInTheDocument();
      expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);

      fireEvent.click(rpeTab);
      expect(rpeTab).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByText("Ritmo medio (min/km)")).not.toBeInTheDocument();
      expect(screen.getByText("RPE medio (1–10)")).toBeInTheDocument();
      expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);

      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("omits RPE series, toggle, and RPE values when hasHealthConsent is false and shows role-appropriate notice", () => {
    const { container, rerender } = render(
      <WeeklyPaceRpeChart
        weeks={sampleWeeks}
        hasHealthConsent={false}
        viewerRole="athlete"
      />,
    );

    expect(
      screen.getByRole("region", { name: "Ritmo medio semanal" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Activa el consentimiento de salud en Ajustes para ver la serie de RPE."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "RPE" })).not.toBeInTheDocument();
    expect(screen.queryByText("RPE medio (1–10)")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);

    const figcaption = container.querySelector("figcaption");
    expect(figcaption).toHaveTextContent("ritmo 5:10 /km");
    expect(figcaption).not.toHaveTextContent(/RPE/i);
    expect(figcaption).not.toHaveTextContent("7,8");

    rerender(
      <WeeklyPaceRpeChart
        weeks={sampleWeeks}
        hasHealthConsent={false}
        viewerRole="manager"
      />,
    );
    expect(
      screen.getByText(
        "La serie de RPE está oculta porque este atleta no ha activado el consentimiento de salud.",
      ),
    ).toBeInTheDocument();
  });

  it("renders accessible empty-pace message when no pace or RPE data is available", () => {
    const noPaceWeeks: WeeklyEvolutionPoint[] = sampleWeeks.map((w) => ({
      ...w,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    }));

    const { container } = render(
      <WeeklyPaceRpeChart weeks={noPaceWeeks} hasHealthConsent={false} />,
    );

    expect(
      screen.getByText(
        "Registra distancia y duración en tus sesiones completadas para ver la evolución de ritmo.",
      ),
    ).toBeInTheDocument();
    expect(container.querySelector("svg.recharts-surface")).toBeNull();
  });

  it("shows the empty state when switching to a series that has no data even if the other series has data", () => {
    const rpeOnlyWeeks: WeeklyEvolutionPoint[] = sampleWeeks.map((w) => ({
      ...w,
      averagePaceSecondsPerKm: null,
    }));

    const { container, rerender } = render(
      <WeeklyPaceRpeChart weeks={rpeOnlyWeeks} hasHealthConsent={true} />,
    );

    expect(container.querySelector("svg.recharts-surface")).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Ritmo" }));
    expect(container.querySelector("svg.recharts-surface")).toBeNull();
    expect(
      screen.getByText(
        "Registra distancia y duración en tus sesiones completadas para ver la evolución de ritmo.",
      ),
    ).toBeInTheDocument();

    const paceOnlyWeeks: WeeklyEvolutionPoint[] = sampleWeeks.map((w) => ({
      ...w,
      averageRpe: null,
    }));

    rerender(<WeeklyPaceRpeChart weeks={paceOnlyWeeks} hasHealthConsent={true} />);
    fireEvent.click(screen.getByRole("tab", { name: "RPE" }));
    expect(container.querySelector("svg.recharts-surface")).toBeNull();
    expect(
      screen.getByText(
        "Registra RPE en tus sesiones completadas para ver la evolución de esfuerzo percibido.",
      ),
    ).toBeInTheDocument();
  });

  it("renders WeeklyPaceRpeTooltip with pace and strictly consent-gated RPE", () => {
    const datum: WeeklyPaceRpeDatum = {
      weekStart: "2026-11-02",
      label: "2 nov",
      rangeLabel: "2 nov – 8 nov",
      averagePaceSecondsPerKm: 280,
      averageRpe: 7.8,
    };

    const { rerender } = render(
      <WeeklyPaceRpeTooltip
        active={true}
        payload={[{ payload: datum }]}
        hasHealthConsent={true}
        showPace={true}
        showRpe={true}
      />,
    );

    expect(screen.getByText("2 nov – 8 nov")).toBeInTheDocument();
    expect(screen.getByText("4:40 /km")).toBeInTheDocument();
    expect(screen.getByText("7,8 / 10")).toBeInTheDocument();

    rerender(
      <WeeklyPaceRpeTooltip
        active={true}
        payload={[{ payload: datum }]}
        hasHealthConsent={false}
        showPace={true}
        showRpe={true}
      />,
    );

    expect(screen.getByText("4:40 /km")).toBeInTheDocument();
    expect(screen.queryByText(/RPE/i)).not.toBeInTheDocument();
    expect(screen.queryByText("7,8 / 10")).not.toBeInTheDocument();
  });
});
