import { render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ClubPage from "@/app/(app)/club/page";
import {
  getAdminClubWorkspace,
  getCatalog,
  getManagerClubData,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
} from "@/lib/org/queries";
import { requireAuth } from "@/lib/permissions/require-auth";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/permissions/require-auth", () => ({
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/org/queries", () => ({
  getAdminClubWorkspace: vi.fn(),
  getCatalog: vi.fn(),
  getManagerClubData: vi.fn(),
  getMyClubs: vi.fn(),
  getMyMembershipRequests: vi.fn(),
  getOrganizationPage: vi.fn(),
}));

vi.mock("@/lib/org/actions", () => ({
  createOrganizationAction: vi.fn(),
  assignManagerAction: vi.fn(),
  removeManagerAction: vi.fn(),
  leaveClubAction: vi.fn(),
  requestToJoinAction: vi.fn(),
  withdrawRequestAction: vi.fn(),
  answerInvitationAction: vi.fn(),
  approveRequestAction: vi.fn(),
  rejectRequestAction: vi.fn(),
  inviteByEmailAction: vi.fn(),
  revokeInvitationAction: vi.fn(),
  expelMemberAction: vi.fn(),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "m@demo.local",
  nick: "Marta",
  roleGlobal: "user" as const,
};
const CLUB = {
  id: ORG_ID,
  name: "Club Norte",
  description: "Salidas por el parque",
  timezone: "Europe/Madrid",
  deleteAt: null,
};

describe("/club page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(getOrganizationPage).mockResolvedValue(CLUB);
    vi.mocked(getCatalog).mockResolvedValue([]);
    vi.mocked(getMyMembershipRequests).mockResolvedValue({ invitations: [], sentRequests: [] });
  });

  it("shows Admin club controls without checking personal memberships or join directory", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "admin-1",
      email: "admin@demo.local",
      nick: "Admin",
      roleGlobal: "admin",
    });
    vi.mocked(getAdminClubWorkspace).mockResolvedValue({
      clubs: [
        {
          id: "org-1",
          name: "Club Demo",
          description: null,
          timezone: "Europe/Madrid",
          deleteAt: null,
          memberCount: 2,
          managers: [{ id: "u-1", nick: "Mgr", email: "m@demo.local", blocked: false }],
        },
      ],
      candidates: [{ id: "u-2", nick: "Atleta", email: "a@demo.local" }],
    });

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).toHaveBeenCalledTimes(1);
    expect(getMyClubs).not.toHaveBeenCalled();
    expect(getCatalog).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "Gestión de clubes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Crear club" })).toBeInTheDocument();
    expect(screen.getByText("Club Demo")).toBeInTheDocument();
    expect(screen.queryByText("Directorio de clubes")).not.toBeInTheDocument();
  });

  it("loads and renders Manager sections when the user is Manager of the selected club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: ORG_ID, name: CLUB.name, role: "manager", isLastManager: true },
    ]);
    vi.mocked(getManagerClubData).mockResolvedValue({
      members: [
        {
          id: USER.id,
          email: USER.email,
          nick: USER.nick,
          role: "manager",
          joinedAt: new Date("2026-11-01T10:00:00Z"),
        },
      ],
      pendingRequests: [],
      pendingInvitations: [],
    });

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(getManagerClubData).toHaveBeenCalledWith(ORG_ID);
    expect(screen.getByRole("heading", { name: "Solicitudes pendientes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invitar al club" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Miembros del club" })).toBeInTheDocument();
  });

  it("shows club header without Manager sections for a non-admin Athlete", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: ORG_ID, name: CLUB.name, role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(getManagerClubData).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: CLUB.name })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Solicitudes pendientes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invitar al club" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Miembros del club" })).not.toBeInTheDocument();
  });

  it("shows the join directory for a non-admin user without a club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([]);

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Directorio de clubes" })).toBeInTheDocument();
  });
});
