import { render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ClubPage from "@/app/(app)/club/page";
import {
  getCatalog,
  getManagerClubData,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
} from "@/lib/org/queries";
import { requireAuth } from "@/lib/permissions/require-auth";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/org/queries", () => ({
  getCatalog: vi.fn(),
  getManagerClubData: vi.fn(),
  getMyClubs: vi.fn(),
  getMyMembershipRequests: vi.fn(),
  getOrganizationPage: vi.fn(),
}));
vi.mock("@/lib/permissions/require-auth", () => ({
  requireAuth: vi.fn(),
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
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "m@demo.local", nick: "Marta", roleGlobal: "user" as const };
const CLUB = {
  id: ORG_ID,
  name: "Club Norte",
  description: "Salidas por el parque",
  timezone: "Europe/Madrid",
  deleteAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireAuth).mockResolvedValue(USER);
  vi.mocked(getOrganizationPage).mockResolvedValue(CLUB);
  vi.mocked(getCatalog).mockResolvedValue([]);
  vi.mocked(getMyMembershipRequests).mockResolvedValue({ invitations: [], sentRequests: [] });
});

describe("/club page", () => {
  it("loads and renders Manager sections when the user is Manager of the selected club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: ORG_ID, name: CLUB.name, role: "manager", isLastManager: true },
    ]);
    vi.mocked(getManagerClubData).mockResolvedValue({
      members: [
        { id: USER.id, email: USER.email, nick: USER.nick, role: "manager", joinedAt: new Date("2026-11-01T10:00:00Z") },
      ],
      pendingRequests: [],
      pendingInvitations: [],
    });

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getManagerClubData).toHaveBeenCalledWith(ORG_ID);
    expect(screen.getByRole("heading", { name: "Solicitudes pendientes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invitar al club" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Miembros del club" })).toBeInTheDocument();
  });

  it("does not load or render Manager sections for an Athlete", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: ORG_ID, name: CLUB.name, role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getManagerClubData).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Solicitudes pendientes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invitar al club" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Miembros del club" })).not.toBeInTheDocument();
  });
});
