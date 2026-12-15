import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DashboardAthleteOption,
  DashboardClubOption,
} from "@/lib/analytics/dashboard-queries";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

const push = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

import { ManagerDashboardView } from "@/components/analytics/ManagerDashboardView";

const CLUB_A: DashboardClubOption = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Madrid Runners",
  role: "manager",
  timezone: "Europe/Madrid",
};

const CLUB_B: DashboardClubOption = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Retiro Trail",
  role: "manager",
  timezone: "Europe/Madrid",
};

const ATHLETE_A: DashboardAthleteOption = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  nick: "Elena",
  email: "elena@example.com",
  label: "Elena (elena@example.com)",
  hasHealthConsent: true,
};

const ATHLETE_B: DashboardAthleteOption = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  nick: "Marco",
  email: "marco@example.com",
  label: "Marco (marco@example.com)",
  hasHealthConsent: false,
};

function buildActiveEvolution(withRpe: boolean): WeeklyEvolution {
  const weeks = [
    {
      weekStart: "2026-10-19",
      volumeMeters: 18000,
      completedSessionsCount: 2,
      averageRpe: withRpe ? 5.0 : null,
    },
    {
      weekStart: "2026-10-26",
      volumeMeters: 21000,
      completedSessionsCount: 3,
      averageRpe: withRpe ? 6.0 : null,
    },
    {
      weekStart: "2026-11-02",
      volumeMeters: 19500,
      completedSessionsCount: 2,
      averageRpe: null,
    },
    {
      weekStart: "2026-11-09",
      volumeMeters: 24000,
      completedSessionsCount: 3,
      averageRpe: withRpe ? 6.5 : null,
    },
    {
      weekStart: "2026-11-16",
      volumeMeters: 25000,
      completedSessionsCount: 3,
      averageRpe: withRpe ? 6.2 : null,
    },
    {
      weekStart: "2026-11-23",
      volumeMeters: 30500,
      completedSessionsCount: 4,
      averageRpe: withRpe ? 7.4 : null,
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
  };
}

function buildEmptyEvolution(): WeeklyEvolution {
  const weeks = [
    { weekStart: "2026-10-19", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    { weekStart: "2026-10-26", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    { weekStart: "2026-11-02", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    { weekStart: "2026-11-09", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    { weekStart: "2026-11-16", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    { weekStart: "2026-11-23", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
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
  };
}

describe("ManagerDashboardView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("muestra estado vacío con enlace a /club cuando el club aún no tiene atletas", () => {
    render(
      <ManagerDashboardView
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        athletes={[]}
        selectedAthlete={null}
        hasHealthConsent={false}
        evolution={null}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByText(CLUB_A.name)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Este club aún no tiene atletas" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir al club" })).toHaveAttribute(
      "href",
      `/club?orgId=${encodeURIComponent(CLUB_A.id)}`,
    );
    expect(screen.queryByLabelText("Atleta")).toBeNull();
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("muestra selector de atleta, consentimiento activo, Volume Alert de Manager, KPIs, gráfica y tabla con RPE medio, y navega al cambiar atleta", () => {
    render(
      <ManagerDashboardView
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        athletes={[ATHLETE_A, ATHLETE_B]}
        selectedAthlete={ATHLETE_A}
        hasHealthConsent={true}
        evolution={buildActiveEvolution(true)}
      />,
    );

    expect(
      screen.getByText(`${CLUB_A.name} · Panel de Manager · Últimas 6 semanas`),
    ).toBeInTheDocument();

    const athleteSelect = screen.getByLabelText("Atleta") as HTMLSelectElement;
    expect(athleteSelect.value).toBe(ATHLETE_A.id);
    expect(Array.from(athleteSelect.options).map((o) => o.textContent)).toEqual([
      ATHLETE_A.label,
      ATHLETE_B.label,
    ]);

    expect(screen.getByText("Consentimiento de salud activo")).toBeInTheDocument();
    expect(screen.getByText("2 atletas en el club")).toBeInTheDocument();
    expect(screen.getByText(/Volume Alert · \+22% vs\. semana anterior/i)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`El volumen semanal completado de ${ATHLETE_A.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ha subido a`, "i")),
    ).toBeInTheDocument();

    expect(screen.getByText("30,5 km", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("7,4 / 10")).toBeInTheDocument();
    expect(screen.getAllByLabelText("RPE 7").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("heading", { name: /evolución de volumen \(6 semanas\)/i }),
    ).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: /rpe medio/i })).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(7);

    fireEvent.change(athleteSelect, { target: { value: ATHLETE_B.id } });
    expect(push).toHaveBeenCalledWith(
      `/dashboard?orgId=${encodeURIComponent(CLUB_A.id)}&athleteId=${encodeURIComponent(ATHLETE_B.id)}`,
    );
  });

  it("oculta todo RPE y muestra aviso de falta de consentimiento sin enlace a /settings cuando hasHealthConsent es false", () => {
    render(
      <ManagerDashboardView
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        athletes={[ATHLETE_B]}
        selectedAthlete={ATHLETE_B}
        hasHealthConsent={false}
        evolution={buildActiveEvolution(false)}
      />,
    );

    expect(screen.getByText("1 atleta en el club")).toBeInTheDocument();
    expect(screen.getByText("Sin consentimiento de salud")).toBeInTheDocument();

    const notice = screen
      .getByText(/no está disponible porque no ha activado el consentimiento de salud/i)
      .closest('[role="status"]');
    expect(notice).not.toBeNull();
    expect(notice).toHaveTextContent(
      `El RPE de ${ATHLETE_B.label} no está disponible porque no ha activado el consentimiento de salud.`,
    );

    expect(screen.getByText("30,5 km", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("No disponible")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^RPE \d+$/i)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
    expect(screen.queryByRole("link", { name: /ajustes/i })).toBeNull();
    expect(
      screen.queryByText((_content, node) => {
        return node?.tagName === "A" && node.getAttribute("href") === "/settings?tab=privacidad";
      }),
    ).toBeNull();

    const table = screen.getByRole("table");
    expect(within(table).queryByRole("columnheader", { name: /rpe medio/i })).toBeNull();
  });

  it("mantiene selector de atleta, muestra estado vacío con enlace a /training y aviso de consentimiento si el atleta no tiene sesiones en 6 semanas", () => {
    render(
      <ManagerDashboardView
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        athletes={[ATHLETE_A, ATHLETE_B]}
        selectedAthlete={ATHLETE_B}
        hasHealthConsent={false}
        evolution={buildEmptyEvolution()}
      />,
    );

    expect(screen.getByLabelText("Atleta")).toHaveValue(ATHLETE_B.id);
    expect(screen.getByText("Sin consentimiento de salud")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      `El RPE de ${ATHLETE_B.label} no está disponible porque no ha activado el consentimiento de salud.`,
    );
    expect(
      screen.getByRole("heading", {
        name: `${ATHLETE_B.label} no tiene sesiones completadas en las últimas 6 semanas`,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir a Entrenamiento" })).toHaveAttribute(
      "href",
      `/training?orgId=${encodeURIComponent(CLUB_A.id)}`,
    );
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("muestra ClubSelector para Manager multiclub y navega a /dashboard?orgId=<clubB> sin athleteId al cambiar club", () => {
    render(
      <ManagerDashboardView
        clubs={[CLUB_A, CLUB_B]}
        activeClub={CLUB_A}
        athletes={[ATHLETE_A]}
        selectedAthlete={ATHLETE_A}
        hasHealthConsent={true}
        evolution={buildActiveEvolution(true)}
      />,
    );

    const clubSelect = screen.getByLabelText("Club activo") as HTMLSelectElement;
    expect(clubSelect.value).toBe(CLUB_A.id);

    fireEvent.change(clubSelect, { target: { value: CLUB_B.id } });
    expect(push).toHaveBeenCalledWith(`/dashboard?orgId=${encodeURIComponent(CLUB_B.id)}`);
    expect(push.mock.calls[0]?.[0]).not.toContain("athleteId");
  });
});
