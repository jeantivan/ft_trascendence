import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import type { WeeklyEvolution, WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

function makePoint(overrides: Partial<WeeklyEvolutionPoint> = {}): WeeklyEvolutionPoint {
  return {
    weekStart: "2026-11-02",
    isCurrentWeek: false,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
    ...overrides,
  };
}

function makeEvolution(overrides: Partial<WeeklyEvolution> = {}): WeeklyEvolution {
  const currentWeek = makePoint({
    weekStart: "2026-11-02",
    isCurrentWeek: true,
    volumeMeters: 24500,
    completedSessionsCount: 4,
    averagePaceSecondsPerKm: 290,
    averageRpe: 6.8,
  });
  const previousWeek = makePoint({
    weekStart: "2026-10-26",
    isCurrentWeek: false,
    volumeMeters: 20000,
    completedSessionsCount: 3,
    averagePaceSecondsPerKm: 300,
    averageRpe: 6,
  });

  return {
    weeks: [
      makePoint({ weekStart: "2026-09-28" }),
      makePoint({ weekStart: "2026-10-05" }),
      makePoint({ weekStart: "2026-10-12" }),
      makePoint({ weekStart: "2026-10-19" }),
      previousWeek,
      currentWeek,
    ],
    currentWeek,
    weeklyFrequency: 3.5,
    volumeTrend: {
      currentWeekMeters: 24500,
      previousWeekMeters: 20000,
      deltaPercent: 22.5,
      volumeAlertTriggered: true,
    },
    summary: {
      totalVolumeMeters: 44500,
      totalCompletedSessions: 7,
      averagePaceSecondsPerKm: 295,
      averageRpe: 6.4,
    },
    bySessionType: [],
    ...overrides,
  };
}

describe("VolumeAlertBanner", () => {
  it("renders nothing when volumeAlertTriggered is false", () => {
    const trend: VolumeTrend = {
      currentWeekMeters: 22000,
      previousWeekMeters: 20000,
      deltaPercent: 10,
      volumeAlertTriggered: false,
    };

    const { container } = render(<VolumeAlertBanner volumeTrend={trend} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders warning alert with rounded-up +10,1% delta for 10.04% spike and km comparison", () => {
    const trend: VolumeTrend = {
      currentWeekMeters: 22008,
      previousWeekMeters: 20000,
      deltaPercent: 10.04,
      volumeAlertTriggered: true,
    };

    render(<VolumeAlertBanner volumeTrend={trend} />);

    const alert = screen.getByRole("status");
    expect(alert).toHaveClass("border-volume-alert");
    expect(alert).toHaveTextContent("Volume Alert · +10,1% vs. semana anterior");
    expect(alert).toHaveTextContent("volumen semanal total de kilómetros");
    expect(alert).toHaveTextContent("22 km");
    expect(alert).toHaveTextContent("20 km");
    expect(alert).toHaveTextContent("la semana anterior");
    expect(alert).toHaveTextContent("progresiva");
  });

  it("renders third-person manager copy with athleteLabel and km values when viewerRole is manager", () => {
    const trend: VolumeTrend = {
      currentWeekMeters: 24500,
      previousWeekMeters: 20000,
      deltaPercent: 22.5,
      volumeAlertTriggered: true,
    };

    render(
      <VolumeAlertBanner
        volumeTrend={trend}
        viewerRole="manager"
        athleteLabel="Elena"
      />,
    );

    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent("Volume Alert · +22,5% vs. semana anterior");
    expect(alert).toHaveTextContent(
      "El volumen semanal total de kilómetros de Elena ha subido a 24,5 km frente a 20 km la semana anterior (más de un 10 % sobre el total semanal). Conviene revisar la progresión de carga para cuidar su recuperación.",
    );
  });

  it("renders fallback third-person manager copy when viewerRole is manager without athleteLabel", () => {
    const trend: VolumeTrend = {
      currentWeekMeters: 24500,
      previousWeekMeters: 20000,
      deltaPercent: 22.5,
      volumeAlertTriggered: true,
    };

    render(<VolumeAlertBanner volumeTrend={trend} viewerRole="manager" />);

    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent(
      "El volumen semanal total de kilómetros de este atleta ha subido a 24,5 km frente a 20 km la semana anterior (más de un 10 % sobre el total semanal). Conviene revisar la progresión de carga para cuidar su recuperación.",
    );
  });
});

describe("AnalyticsKpiGrid", () => {
  it("renders all 4 KPI cards including RpeBadge, / 10, and frequency when health consent is true", () => {
    const evolution = makeEvolution();

    render(<AnalyticsKpiGrid evolution={evolution} hasHealthConsent={true} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Indicadores de la semana actual" }),
    ).toBeInTheDocument();

    expect(screen.getByText("Volumen semanal")).toBeInTheDocument();
    expect(screen.getByText("24,5 km")).toBeInTheDocument();
    expect(screen.getByText("Semana anterior: 20 km")).toBeInTheDocument();
    expect(screen.getByText("Total periodo: 44,5 km")).toBeInTheDocument();

    expect(screen.getByText("Variación semanal")).toBeInTheDocument();
    expect(screen.getByText("+22,5%")).toBeInTheDocument();
    expect(screen.getByText("Subida >10%")).toBeInTheDocument();
    expect(screen.getByText("Respecto a la semana anterior")).toBeInTheDocument();

    expect(screen.getByText("Sesiones completadas")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("Esta semana")).toBeInTheDocument();
    expect(screen.getByText("Total 6 sem.: 7 sesiones")).toBeInTheDocument();
    expect(screen.queryByText(/Media \d+ sem\./)).toBeNull();

    expect(screen.getByText("RPE medio")).toBeInTheDocument();
    const rpeBadge = screen.getByLabelText("RPE 7");
    expect(rpeBadge).toHaveTextContent("7");
    expect(screen.getByText("6,8 / 10")).toBeInTheDocument();
    expect(screen.getByText("Duro / Intenso")).toBeInTheDocument();
  });

  it("renders variation badge variants for progress, decline, stable, and missing reference", () => {
    const progress = makeEvolution({
      volumeTrend: {
        currentWeekMeters: 21000,
        previousWeekMeters: 20000,
        deltaPercent: 5,
        volumeAlertTriggered: false,
      },
    });
    const { rerender } = render(<AnalyticsKpiGrid evolution={progress} hasHealthConsent={true} />);
    expect(screen.getByText("En progreso")).toHaveClass("text-rpe-low");

    const decline = makeEvolution({
      volumeTrend: {
        currentWeekMeters: 18000,
        previousWeekMeters: 20000,
        deltaPercent: -10,
        volumeAlertTriggered: false,
      },
    });
    rerender(<AnalyticsKpiGrid evolution={decline} hasHealthConsent={true} />);
    expect(screen.getByText("En descenso")).toHaveClass("text-text-secondary");

    const stable = makeEvolution({
      volumeTrend: {
        currentWeekMeters: 20000,
        previousWeekMeters: 20000,
        deltaPercent: 0,
        volumeAlertTriggered: false,
      },
    });
    rerender(<AnalyticsKpiGrid evolution={stable} hasHealthConsent={true} />);
    expect(screen.getByText("Estable")).toHaveClass("text-text-secondary");

    const noRef = makeEvolution({
      volumeTrend: {
        currentWeekMeters: 10000,
        previousWeekMeters: 0,
        deltaPercent: null,
        volumeAlertTriggered: false,
      },
    });
    rerender(<AnalyticsKpiGrid evolution={noRef} hasHealthConsent={true} />);
    expect(screen.getByText("Sin referencia")).toBeInTheDocument();
    expect(screen.getByText("Sin datos en la semana anterior")).toBeInTheDocument();
  });

  it("renders em dash when health consent is true and averageRpe is null", () => {
    const currentWeek = makePoint({
      weekStart: "2026-11-02",
      isCurrentWeek: true,
      volumeMeters: 15000,
      completedSessionsCount: 2,
      averageRpe: null,
    });
    const evolution = makeEvolution({
      currentWeek,
      volumeTrend: {
        currentWeekMeters: 15000,
        previousWeekMeters: 15000,
        deltaPercent: 0,
        volumeAlertTriggered: false,
      },
    });

    render(<AnalyticsKpiGrid evolution={evolution} hasHealthConsent={true} />);

    expect(screen.queryByLabelText(/RPE \d+/)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Sin RPE registrado esta semana")).toBeInTheDocument();
  });

  it("omits RpeBadge and any RPE numbers when hasHealthConsent is false and links to privacy settings", () => {
    const evolution = makeEvolution();

    render(<AnalyticsKpiGrid evolution={evolution} hasHealthConsent={false} />);

    expect(screen.queryByLabelText(/RPE \d+/)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
    expect(screen.queryByText("6,8")).toBeNull();
    expect(screen.queryByText("Duro / Intenso")).toBeNull();

    expect(screen.getByText("No disponible")).toBeInTheDocument();
    expect(
      screen.getByText("Activa el consentimiento de salud para ver tu RPE medio."),
    ).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "Gestionar en Ajustes" });
    expect(link).toHaveAttribute("href", "/settings?tab=privacidad");
  });

  it("renders manager consent message without privacy settings link or RPE values when viewerRole is manager and hasHealthConsent is false", () => {
    const evolution = makeEvolution();

    render(
      <AnalyticsKpiGrid
        evolution={evolution}
        hasHealthConsent={false}
        viewerRole="manager"
      />,
    );

    expect(screen.queryByLabelText(/RPE \d+/)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
    expect(screen.queryByText("6,8")).toBeNull();
    expect(screen.queryByText("Duro / Intenso")).toBeNull();

    expect(screen.getByText("No disponible")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Este atleta no ha activado el consentimiento de salud para mostrar su RPE.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Gestionar en Ajustes" })).toBeNull();
  });

  it("adapts labels for historical custom ranges and 1-week ranges safely", () => {
    const singleWeek = makePoint({
      weekStart: "2026-09-07",
      isCurrentWeek: false,
      volumeMeters: 14000,
      completedSessionsCount: 2,
      averageRpe: null,
    });
    const singleEvolution = makeEvolution({
      weeks: [singleWeek],
      currentWeek: singleWeek,
      weeklyFrequency: 2,
      volumeTrend: {
        currentWeekMeters: 14000,
        previousWeekMeters: 0,
        deltaPercent: null,
        volumeAlertTriggered: false,
      },
      summary: {
        totalVolumeMeters: 14000,
        totalCompletedSessions: 2,
        averagePaceSecondsPerKm: 300,
        averageRpe: null,
      },
    });

    render(<AnalyticsKpiGrid evolution={singleEvolution} hasHealthConsent={true} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Indicadores del periodo seleccionado" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Volumen última semana")).toBeInTheDocument();
    expect(screen.getByText("Total periodo: 14 km")).toBeInTheDocument();
    expect(screen.getByText("Rango de 1 semana")).toBeInTheDocument();
    expect(screen.getByText("En la última semana")).toBeInTheDocument();
    expect(screen.getByText("Total 1 sem.: 2 sesiones")).toBeInTheDocument();
    expect(screen.queryByText(/Media \d+ sem\./)).toBeNull();
    expect(screen.getByText("Sin RPE registrado esa semana")).toBeInTheDocument();
  });
});
