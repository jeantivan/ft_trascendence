import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionTypeDistributionItem } from "@/lib/analytics/weekly-evolution";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

import {
  SessionTypeDistributionChart,
  type SessionTypePieDatum,
  SessionTypeTooltip,
} from "@/components/analytics/SessionTypeDistributionChart";

const sampleDistribution: SessionTypeDistributionItem[] = [
  {
    sessionType: "rodaje",
    volumeMeters: 30000,
    completedSessionsCount: 4,
    sharePercent: 60,
  },
  {
    sessionType: "intervalos",
    volumeMeters: 12000,
    completedSessionsCount: 2,
    sharePercent: 24,
  },
  {
    sessionType: "tirada_larga",
    volumeMeters: 8000,
    completedSessionsCount: 1,
    sharePercent: 16,
  },
];

describe("SessionTypeDistributionChart", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders PieChart, SSR figcaption, interactive legend buttons, and emits zero console warnings", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { container } = render(
        <SessionTypeDistributionChart
          bySessionType={sampleDistribution}
          orgId="org-1"
          filters={{ mode: "preset", weeks: 6 }}
        />,
      );

      expect(
        screen.getByRole("region", { name: "Distribución por tipo de sesión" }),
      ).toBeInTheDocument();
      expect(container.querySelector("svg.recharts-surface")).not.toBeNull();

      const figcaption = container.querySelector("figcaption");
      expect(figcaption).toHaveTextContent("Rodaje: 30 km, 4 sesiones (60%)");
      expect(figcaption).toHaveTextContent("Intervalos: 12 km, 2 sesiones (24%)");
      expect(figcaption).toHaveTextContent("Tirada larga: 8 km, 1 sesión (16%)");

      const rodajeBtn = screen.getByRole("button", { name: /Rodaje/i });
      const intervalosBtn = screen.getByRole("button", { name: /Intervalos/i });
      expect(rodajeBtn).toHaveAttribute("aria-pressed", "false");

      fireEvent.focus(intervalosBtn);
      expect(
        screen.getByText("Intervalos: 12 km · 2 sesiones · 24%"),
      ).toBeInTheDocument();

      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("toggles sessionType filter and updates live readout when clicking or hovering a Pie sector", () => {
    const { container } = render(
      <SessionTypeDistributionChart
        bySessionType={sampleDistribution}
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    const sectors = container.querySelectorAll(".recharts-pie-sector");
    expect(sectors).toHaveLength(3);

    fireEvent.mouseEnter(sectors[0]);
    expect(
      screen.getByText("Rodaje: 30 km · 4 sesiones · 60%"),
    ).toBeInTheDocument();

    const hoveredSectors = container.querySelectorAll(".recharts-pie-sector");
    fireEvent.mouseLeave(hoveredSectors[0]);
    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(screen.getByText("50 km")).toBeInTheDocument();

    const rodajeBtn = screen.getByRole("button", { name: /Rodaje/i });
    fireEvent.mouseEnter(rodajeBtn);
    expect(screen.queryByText("Total")).not.toBeInTheDocument();
    fireEvent.mouseLeave(rodajeBtn);
    expect(screen.getByText("Total")).toBeInTheDocument();

    const updatedSectors = container.querySelectorAll(".recharts-pie-sector");
    fireEvent.click(updatedSectors[1]);
    expect(push).toHaveBeenCalledWith(
      "/dashboard?orgId=org-1&sessionType=intervalos",
      { scroll: false },
    );
  });

  it("toggles sessionType filter in URL when clicking legend button while preserving active range and athleteId", () => {
    const { rerender } = render(
      <SessionTypeDistributionChart
        bySessionType={sampleDistribution}
        orgId="org-1"
        athleteId="ath-2"
        filters={{ mode: "preset", weeks: 12 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Intervalos/i }));
    expect(push).toHaveBeenCalledWith(
      "/dashboard?orgId=org-1&athleteId=ath-2&weeks=12&sessionType=intervalos",
      { scroll: false },
    );

    rerender(
      <SessionTypeDistributionChart
        bySessionType={sampleDistribution}
        orgId="org-1"
        athleteId="ath-2"
        filters={{ mode: "preset", weeks: 12, sessionType: "intervalos" }}
      />,
    );

    expect(screen.getByText("Filtro: Intervalos")).toBeInTheDocument();
    const intervalosBtn = screen.getByRole("button", { name: /Intervalos/i });
    expect(intervalosBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(intervalosBtn);
    expect(push).toHaveBeenLastCalledWith(
      "/dashboard?orgId=org-1&athleteId=ath-2&weeks=12",
      { scroll: false },
    );
  });

  it("handles zero-distance completed sessions and empty distributions gracefully", () => {
    const zeroDistance: SessionTypeDistributionItem[] = [
      {
        sessionType: "fartlek",
        volumeMeters: 0,
        completedSessionsCount: 2,
        sharePercent: 0,
      },
    ];

    const { rerender } = render(
      <SessionTypeDistributionChart
        bySessionType={zeroDistance}
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(
      screen.getByText("No hay distancia registrada para calcular la distribución por tipo."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Fartlek/i })).toBeInTheDocument();

    rerender(
      <SessionTypeDistributionChart
        bySessionType={[]}
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );
    expect(
      screen.getByText("No hay sesiones completadas para mostrar la distribución por tipo."),
    ).toBeInTheDocument();
  });

  it("renders a visible Pie sector for short sub-50m sessions using exact meters", () => {
    const shortDistance: SessionTypeDistributionItem[] = [
      {
        sessionType: "cuestas",
        volumeMeters: 30,
        completedSessionsCount: 1,
        sharePercent: 100,
      },
    ];

    const { container } = render(
      <SessionTypeDistributionChart
        bySessionType={shortDistance}
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(container.querySelectorAll(".recharts-pie-sector")).toHaveLength(1);
  });

  it("renders SessionTypeTooltip with label, km, sessions, and share percentage", () => {
    const datum: SessionTypePieDatum = {
      sessionType: "cuestas",
      label: "Cuestas",
      volumeMeters: 14500,
      completedSessionsCount: 3,
      sharePercent: 28.4,
      fill: "var(--color-session-cuestas)",
    };

    render(<SessionTypeTooltip active={true} payload={[{ payload: datum }]} />);

    expect(screen.getByText("Cuestas")).toBeInTheDocument();
    expect(screen.getByText("14,5 km")).toBeInTheDocument();
    expect(screen.getByText("3 sesiones")).toBeInTheDocument();
    expect(screen.getByText("28,4%")).toBeInTheDocument();
  });
});
