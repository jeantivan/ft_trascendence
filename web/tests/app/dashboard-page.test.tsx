import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDashboardPageData } from "@/lib/analytics/dashboard-queries";
import { getDefaultAnalyticsFilters } from "@/lib/analytics/filters";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

const push = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));
vi.mock("@/lib/analytics/dashboard-queries", () => ({
  getDashboardPageData: vi.fn(),
}));

import DashboardPage from "@/app/(app)/dashboard/page";

const CLUB_1 = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Madrid Runners",
  role: "athlete" as const,
  timezone: "Europe/Madrid",
};

const CLUB_2 = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Retiro Trail",
  role: "athlete" as const,
  timezone: "Europe/Madrid",
};

function buildActiveEvolution(overrides?: Partial<WeeklyEvolution>): WeeklyEvolution {
  const weeks = [
    {
      weekStart: "2026-10-19",
      isCurrentWeek: false,
      volumeMeters: 18000,
      completedSessionsCount: 2,
      averagePaceSecondsPerKm: 310,
      averageRpe: 5.0,
    },
    {
      weekStart: "2026-10-26",
      isCurrentWeek: false,
      volumeMeters: 21000,
      completedSessionsCount: 3,
      averagePaceSecondsPerKm: 300,
      averageRpe: 6.0,
    },
    {
      weekStart: "2026-11-02",
      isCurrentWeek: false,
      volumeMeters: 19500,
      completedSessionsCount: 2,
      averagePaceSecondsPerKm: 295,
      averageRpe: null,
    },
    {
      weekStart: "2026-11-09",
      isCurrentWeek: false,
      volumeMeters: 24000,
      completedSessionsCount: 3,
      averagePaceSecondsPerKm: 290,
      averageRpe: 6.5,
    },
    {
      weekStart: "2026-11-16",
      isCurrentWeek: false,
      volumeMeters: 25000,
      completedSessionsCount: 3,
      averagePaceSecondsPerKm: 285,
      averageRpe: 6.2,
    },
    {
      weekStart: "2026-11-23",
      isCurrentWeek: true,
      volumeMeters: 30500,
      completedSessionsCount: 4,
      averagePaceSecondsPerKm: 280,
      averageRpe: 7.4,
    },
  ];

  return {
    weeks,
    currentWeek: { ...weeks[5] },
    weeklyFrequency: 2.8,
    volumeTrend: {
      currentWeekMeters: 30500,
      previousWeekMeters: 25000,
      deltaPercent: 22,
      volumeAlertTriggered: true,
    },
    summary: {
      totalVolumeMeters: 138000,
      totalCompletedSessions: 17,
      averagePaceSecondsPerKm: 291,
      averageRpe: 6.3,
    },
    bySessionType: [
      {
        sessionType: "rodaje",
        volumeMeters: 90000,
        completedSessionsCount: 11,
        sharePercent: 65.2,
      },
      {
        sessionType: "intervalos",
        volumeMeters: 48000,
        completedSessionsCount: 6,
        sharePercent: 34.8,
      },
    ],
    ...overrides,
  };
}

function buildEmptyEvolution(): WeeklyEvolution {
  const weeks = [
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
      isCurrentWeek: false,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    },
    {
      weekStart: "2026-11-09",
      isCurrentWeek: false,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    },
    {
      weekStart: "2026-11-16",
      isCurrentWeek: false,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    },
    {
      weekStart: "2026-11-23",
      isCurrentWeek: true,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    },
  ];

  return {
    weeks,
    currentWeek: { ...weeks[5] },
    weeklyFrequency: 0,
    volumeTrend: {
      currentWeekMeters: 0,
      previousWeekMeters: 0,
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

describe("/dashboard page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("muestra vista limpia para Admin con enlaces a /admin/accounts y /club y sin datos de salud", async () => {
    vi.mocked(getDashboardPageData).mockResolvedValue({ status: "admin" });

    render(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(getDashboardPageData).toHaveBeenCalledWith({
      orgId: undefined,
      athleteId: undefined,
      weeks: undefined,
      from: undefined,
      to: undefined,
      sessionType: undefined,
    });
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /gestionar cuentas/i })).toHaveAttribute(
      "href",
      "/admin/accounts",
    );
    expect(screen.getByRole("link", { name: /gestionar clubes/i })).toHaveAttribute("href", "/club");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
  });

  it("muestra estado vacío con enlace a /club cuando el usuario no pertenece a ningún club", async () => {
    vi.mocked(getDashboardPageData).mockResolvedValue({ status: "no-club" });

    render(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /ningún club/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /explorar clubes/i })).toHaveAttribute("href", "/club");
  });

  it("muestra KPIs, Volume Alert, RPE medio, las 3 gráficas y tabla a 6 semanas para Athlete con consentimiento", async () => {
    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "athlete",
      clubs: [CLUB_1, CLUB_2],
      activeClub: CLUB_2,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "athlete",
      orgId: CLUB_2.id,
      athleteId: "ath-1",
      hasHealthConsent: true,
      evolution: buildActiveEvolution(),
    });

    render(
      await DashboardPage({
        searchParams: Promise.resolve({
          orgId: CLUB_2.id,
          athleteId: "ath-1",
          weeks: "6",
        }),
      }),
    );

    expect(getDashboardPageData).toHaveBeenCalledWith({
      orgId: CLUB_2.id,
      athleteId: "ath-1",
      weeks: "6",
      from: undefined,
      to: undefined,
      sessionType: undefined,
    });
    expect(screen.getByLabelText(/club activo/i)).toHaveValue(CLUB_2.id);
    expect(screen.getByText(/Volume Alert · \+22% vs\. semana anterior/i)).toBeInTheDocument();
    expect(screen.getByText("30,5 km", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("7,4 / 10")).toBeInTheDocument();
    expect(screen.getAllByLabelText("RPE 7").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("heading", { name: /evolución de volumen \(6 semanas\)/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /ritmo medio y rpe semanal/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /distribución por tipo de sesión/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Exportar métricas" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exportar JSON" })).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /ritmo medio/i })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: /rpe medio/i })).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(7);
  });

  it("oculta RPE medio y columna RPE cuando el Athlete no tiene consentimiento de salud, enlazando a /settings", async () => {
    const evolution = buildActiveEvolution({
      weeks: [
        { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 310, averageRpe: null },
        { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 21000, completedSessionsCount: 3, averagePaceSecondsPerKm: 300, averageRpe: null },
        { weekStart: "2026-11-02", isCurrentWeek: false, volumeMeters: 19500, completedSessionsCount: 2, averagePaceSecondsPerKm: 295, averageRpe: null },
        { weekStart: "2026-11-09", isCurrentWeek: false, volumeMeters: 24000, completedSessionsCount: 3, averagePaceSecondsPerKm: 290, averageRpe: null },
        { weekStart: "2026-11-16", isCurrentWeek: false, volumeMeters: 25000, completedSessionsCount: 3, averagePaceSecondsPerKm: 285, averageRpe: null },
        { weekStart: "2026-11-23", isCurrentWeek: true, volumeMeters: 26000, completedSessionsCount: 3, averagePaceSecondsPerKm: 280, averageRpe: null },
      ],
      currentWeek: {
        weekStart: "2026-11-23",
        isCurrentWeek: true,
        volumeMeters: 26000,
        completedSessionsCount: 3,
        averagePaceSecondsPerKm: 280,
        averageRpe: null,
      },
      volumeTrend: {
        currentWeekMeters: 26000,
        previousWeekMeters: 25000,
        deltaPercent: 4,
        volumeAlertTriggered: false,
      },
      summary: {
        totalVolumeMeters: 133500,
        totalCompletedSessions: 16,
        averagePaceSecondsPerKm: 292,
        averageRpe: null,
      },
    });

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "athlete",
      clubs: [CLUB_1],
      activeClub: CLUB_1,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "athlete",
      orgId: CLUB_1.id,
      athleteId: "ath-1",
      hasHealthConsent: false,
      evolution,
    });

    render(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(screen.queryByText(/volume alert/i)).toBeNull();
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "Ritmo medio semanal" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /gestionar en ajustes/i })).toHaveAttribute(
      "href",
      "/settings?tab=privacidad",
    );
    const table = screen.getByRole("table");
    expect(within(table).queryByRole("columnheader", { name: /rpe medio/i })).toBeNull();
  });

  it("muestra estado vacío con enlace a /training cuando el Athlete no tiene sesiones completadas en las últimas 6 semanas", async () => {
    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "athlete",
      clubs: [CLUB_1],
      activeClub: CLUB_1,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "athlete",
      orgId: CLUB_1.id,
      athleteId: "ath-1",
      hasHealthConsent: false,
      evolution: buildEmptyEvolution(),
    });

    render(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByLabelText("Periodo")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /no tienes sesiones completadas en las últimas 6 semanas/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ir a entrenamiento/i })).toHaveAttribute(
      "href",
      `/training?orgId=${encodeURIComponent(CLUB_1.id)}`,
    );
    expect(screen.getByRole("link", { name: /ajustes de privacidad/i })).toHaveAttribute(
      "href",
      "/settings?tab=privacidad",
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Exportar métricas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Exportar CSV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Exportar JSON" })).toBeNull();
  });

  it("mantiene barra de filtros, muestra filterError y permite restablecer filtros en estado vacío filtrado para Athlete", async () => {
    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "athlete",
      clubs: [CLUB_1],
      activeClub: CLUB_1,
      filters: { mode: "custom", from: "2026-10-01", to: "2026-11-01", sessionType: "intervalos" },
      filterError: "Algunos filtros de la URL no eran válidos y se han restablecido a valores seguros.",
      role: "athlete",
      orgId: CLUB_1.id,
      athleteId: "ath-1",
      hasHealthConsent: true,
      evolution: buildEmptyEvolution(),
    });

    render(
      await DashboardPage({
        searchParams: Promise.resolve({
          from: "2026-10-01",
          to: "2026-11-01",
          sessionType: "intervalos",
        }),
      }),
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-10-01");
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-11-01");
    expect(screen.getByLabelText("Tipo de sesión")).toHaveValue("intervalos");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Algunos filtros de la URL no eran válidos y se han restablecido a valores seguros.",
    );
    expect(
      screen.getByRole("heading", { name: "No hay sesiones completadas con los filtros actuales" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Restablecer filtros" })[0],
    ).toHaveAttribute("href", `/dashboard?orgId=${encodeURIComponent(CLUB_1.id)}`);
    expect(screen.queryByRole("button", { name: "Exportar CSV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Exportar JSON" })).toBeNull();
  });

  it("muestra selector de atleta, Volume Alert de Manager, KPIs, RPE, gráficas y tabla para Manager cuando el atleta tiene consentimiento", async () => {
    const managerClub = { ...CLUB_1, role: "manager" as const };
    const athleteA = {
      id: "ath-1",
      nick: "Elena",
      email: "elena@example.com",
      label: "Elena (elena@example.com)",
      hasHealthConsent: true,
    };
    const athleteB = {
      id: "ath-2",
      nick: "Marco",
      email: "marco@example.com",
      label: "Marco (marco@example.com)",
      hasHealthConsent: false,
    };

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [managerClub, CLUB_2],
      activeClub: managerClub,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "manager",
      orgId: managerClub.id,
      athletes: [athleteA, athleteB],
      selectedAthlete: athleteA,
      hasHealthConsent: true,
      evolution: buildActiveEvolution(),
    });

    render(
      await DashboardPage({
        searchParams: Promise.resolve({
          orgId: managerClub.id,
          athleteId: athleteA.id,
          from: "2026-10-19",
          to: "2026-11-29",
          sessionType: "rodaje",
        }),
      }),
    );

    expect(getDashboardPageData).toHaveBeenCalledWith({
      orgId: managerClub.id,
      athleteId: athleteA.id,
      weeks: undefined,
      from: "2026-10-19",
      to: "2026-11-29",
      sessionType: "rodaje",
    });
    expect(screen.getByLabelText(/club activo/i)).toHaveValue(managerClub.id);
    expect(screen.getByLabelText("Atleta")).toHaveValue(athleteA.id);
    expect(screen.getByText("Consentimiento de salud activo")).toBeInTheDocument();
    expect(screen.getByText(/Volume Alert · \+22% vs\. semana anterior/i)).toBeInTheDocument();
    expect(screen.getByText("30,5 km", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("7,4 / 10")).toBeInTheDocument();
    expect(screen.getAllByLabelText("RPE 7").length).toBeGreaterThanOrEqual(1);

    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /rpe medio/i })).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(7);
  });

  it("oculta RPE y muestra aviso de falta de consentimiento para Manager cuando hasHealthConsent es false", async () => {
    const managerClub = { ...CLUB_1, role: "manager" as const };
    const athleteB = {
      id: "ath-2",
      nick: "Marco",
      email: "marco@example.com",
      label: "Marco (marco@example.com)",
      hasHealthConsent: false,
    };

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [managerClub],
      activeClub: managerClub,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "manager",
      orgId: managerClub.id,
      athletes: [athleteB],
      selectedAthlete: athleteB,
      hasHealthConsent: false,
      evolution: buildActiveEvolution({
        weeks: [
          { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 310, averageRpe: null },
          { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 21000, completedSessionsCount: 3, averagePaceSecondsPerKm: 300, averageRpe: null },
          { weekStart: "2026-11-02", isCurrentWeek: false, volumeMeters: 19500, completedSessionsCount: 2, averagePaceSecondsPerKm: 295, averageRpe: null },
          { weekStart: "2026-11-09", isCurrentWeek: false, volumeMeters: 24000, completedSessionsCount: 3, averagePaceSecondsPerKm: 290, averageRpe: null },
          { weekStart: "2026-11-16", isCurrentWeek: false, volumeMeters: 25000, completedSessionsCount: 3, averagePaceSecondsPerKm: 285, averageRpe: null },
          { weekStart: "2026-11-23", isCurrentWeek: true, volumeMeters: 26000, completedSessionsCount: 3, averagePaceSecondsPerKm: 280, averageRpe: null },
        ],
        currentWeek: {
          weekStart: "2026-11-23",
          isCurrentWeek: true,
          volumeMeters: 26000,
          completedSessionsCount: 3,
          averagePaceSecondsPerKm: 280,
          averageRpe: null,
        },
        volumeTrend: {
          currentWeekMeters: 26000,
          previousWeekMeters: 25000,
          deltaPercent: 4,
          volumeAlertTriggered: false,
        },
        summary: {
          totalVolumeMeters: 133500,
          totalCompletedSessions: 16,
          averagePaceSecondsPerKm: 292,
          averageRpe: null,
        },
      }),
    });

    render(await DashboardPage({ searchParams: Promise.resolve({ orgId: managerClub.id }) }));

    expect(screen.getByLabelText("Atleta")).toHaveValue(athleteB.id);
    expect(screen.getByText("Sin consentimiento de salud")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      `El RPE de ${athleteB.label} no está disponible porque no ha activado el consentimiento de salud.`,
    );
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /ajustes/i })).toBeNull();

    const table = screen.getByRole("table");
    expect(within(table).queryByRole("columnheader", { name: /rpe medio/i })).toBeNull();
  });

  it("muestra estado vacío con enlace a /club cuando el club del Manager aún no tiene atletas", async () => {
    const managerClub = { ...CLUB_1, role: "manager" as const };
    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [managerClub, CLUB_2],
      activeClub: managerClub,
      filters: getDefaultAnalyticsFilters(),
      filterError: null,
      role: "manager",
      orgId: managerClub.id,
      athletes: [],
      selectedAthlete: null,
      hasHealthConsent: false,
      evolution: null,
    });

    render(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByLabelText(/club activo/i)).toHaveValue(managerClub.id);
    expect(
      screen.getByRole("heading", { name: "Este club aún no tiene atletas" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir al club" })).toHaveAttribute(
      "href",
      `/club?orgId=${encodeURIComponent(managerClub.id)}`,
    );
    expect(screen.queryByLabelText("Atleta")).toBeNull();
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
  });
});
