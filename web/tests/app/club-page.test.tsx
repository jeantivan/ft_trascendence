import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ClubPage from "@/app/(app)/club/page";
import {
  getAdminClubWorkspace,
  getCatalog,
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
}));

describe("/club page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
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

  it("shows club header for a non-admin member", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "user-1",
      email: "u@demo.local",
      nick: "Uno",
      roleGlobal: "user",
    });
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: "org-1", name: "Club Demo", role: "athlete", isLastManager: false },
    ]);
    vi.mocked(getOrganizationPage).mockResolvedValue({
      id: "org-1",
      name: "Club Demo",
      description: "Salimos los martes",
      timezone: "Europe/Madrid",
      deleteAt: null,
    });

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "Club Demo" })).toBeInTheDocument();
  });

  it("shows the join directory for a non-admin user without a club", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "user-2",
      email: "u2@demo.local",
      nick: "Dos",
      roleGlobal: "user",
    });
    vi.mocked(getMyClubs).mockResolvedValue([]);
    vi.mocked(getCatalog).mockResolvedValue([]);
    vi.mocked(getMyMembershipRequests).mockResolvedValue({ invitations: [], sentRequests: [] });

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Directorio de clubes" })).toBeInTheDocument();
  });
});
