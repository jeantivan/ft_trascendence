import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTrainingPageData } from "@/lib/training/queries";

const push = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));
vi.mock("@/lib/training/queries", () => ({
  getTrainingPageData: vi.fn(),
}));
vi.mock("@/lib/training/actions", () => ({
  createTrainingTemplateAction: vi.fn(),
  updateTrainingTemplateAction: vi.fn(),
  deleteTrainingTemplateAction: vi.fn(),
  assignTrainingTemplateAction: vi.fn(),
  createCustomizedSessionAction: vi.fn(),
  updateManagerSessionAction: vi.fn(),
  deleteManagerSessionAction: vi.fn(),
  createFreeSessionAction: vi.fn(),
  updateFreeSessionAction: vi.fn(),
  deleteFreeSessionAction: vi.fn(),
  createSessionLogAction: vi.fn(),
  updateSessionLogAction: vi.fn(),
  deleteSessionLogAction: vi.fn(),
  createFreeSessionWithLogAction: vi.fn(),
  getSessionLogAction: vi.fn(),
}));

import TrainingPage from "@/app/(app)/training/page";

const CLUB_1 = { id: "11111111-1111-4111-8111-111111111111", name: "Madrid Runners" };
const CLUB_2 = { id: "22222222-2222-4222-8222-222222222222", name: "Retiro Trail" };

describe("/training page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("muestra estado vacío con enlace a /club cuando el usuario no pertenece a ningún club", async () => {
    vi.mocked(getTrainingPageData).mockResolvedValue({ status: "no-club" });

    render(await TrainingPage({ searchParams: Promise.resolve({}) }));

    expect(getTrainingPageData).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole("heading", { level: 1, name: "Entrenamiento" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /ningún club/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /explorar clubes/i })).toHaveAttribute("href", "/club");
  });

  it("muestra la agenda del atleta con selector de club y controles de sesión libre sin controles de manager", async () => {
    vi.mocked(getTrainingPageData).mockResolvedValue({
      status: "ready",
      clubs: [CLUB_1, CLUB_2],
      activeClub: CLUB_2,
      role: "athlete",
      templates: [
        {
          id: "tpl-1",
          orgId: CLUB_2.id,
          name: "Base Trail",
          createdBy: "manager-1",
          sessions: [
            {
              sessionType: "cuestas",
              dayOffset: 0,
              position: 0,
              targetDistanceM: 8000,
              targetPaceSPerKm: 280,
              targetDurationS: 2240,
            },
          ],
        },
      ],
      groups: [],
      athletes: [],
      sessions: [
        {
          id: "sess-1",
          orgId: CLUB_2.id,
          origin: "template",
          sessionType: "cuestas",
          targetDistanceM: 8000,
          targetDurationS: 2240,
          targetPaceSPerKm: 280,
          scheduledDate: "2026-11-24",
          groupId: "grp-trail",
          groupName: "Trail Medio",
          athleteId: null,
          athleteLabel: null,
          customizesSessionId: null,
          athleteStatus: "pending",
          hasLogs: false,
          loggedAthleteIds: [],
          customizedAthleteIds: [],
          hasActiveEvent: false,
        },
      ],
      defaultStartDate: "2026-11-24",
      clubTimezone: "Europe/Madrid",
      hasHealthConsent: false,
    });

    render(await TrainingPage({ searchParams: Promise.resolve({ orgId: CLUB_2.id }) }));

    expect(getTrainingPageData).toHaveBeenCalledWith(CLUB_2.id);
    expect(screen.getByLabelText(/club activo/i)).toHaveValue(CLUB_2.id);
    expect(screen.getByRole("button", { name: /registrar sesión libre/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /planificar sesión libre/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /registrar métricas/i })).toBeInTheDocument();
    expect(screen.getByText(/Grupo · Trail Medio/)).toBeInTheDocument();
    expect(screen.getByText(/8 km · 4:40 \/km · 37:20/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /nueva plantilla/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /editar/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /eliminar/i })).toBeNull();
  });
});
