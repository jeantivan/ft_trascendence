import { render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ClubPage from "@/app/(app)/club/page";
import {
  getAdminClubWorkspace,
  getCatalog,
  getClubGroupPeople,
  getClubGroups,
  getClubProfileMembers,
  getClubResources,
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
  getClubGroupPeople: vi.fn(),
  getClubGroups: vi.fn(),
  getClubProfileMembers: vi.fn(),
  getClubResources: vi.fn(),
  getManagerClubData: vi.fn(),
  getMyClubs: vi.fn(),
  getMyMembershipRequests: vi.fn(),
  getOrganizationPage: vi.fn(),
}));

vi.mock("@/lib/org/group-actions", () => ({
  createGroupAction: vi.fn(),
  updateGroupAction: vi.fn(),
  deleteGroupAction: vi.fn(),
  addGroupMemberAction: vi.fn(),
  removeGroupMemberAction: vi.fn(),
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

const CLUB_A_ID = "11111111-1111-4111-8111-111111111111";
const CLUB_B_ID = "22222222-2222-4222-8222-222222222222";
const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "m@demo.local",
  nick: "Marta",
  roleGlobal: "user" as const,
};
const CLUB_A = {
  id: CLUB_A_ID,
  name: "Club Norte",
  description: "Salidas por el parque",
  timezone: "Europe/Madrid",
  deleteAt: null,
};
const MANAGER_DATA = {
  members: [
    {
      id: USER.id,
      email: USER.email,
      nick: USER.nick,
      role: "manager" as const,
      joinedAt: new Date("2026-11-01T10:00:00Z"),
    },
  ],
  pendingRequests: [],
  pendingInvitations: [],
};

describe("/club page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(getOrganizationPage).mockResolvedValue(CLUB_A);
    vi.mocked(getCatalog).mockResolvedValue([
      { id: CLUB_A_ID, name: "Club Norte", description: "Salidas suaves", deleteAt: null, memberCount: 3 },
      { id: CLUB_B_ID, name: "Club Sur", description: "Series en pista", deleteAt: null, memberCount: 5 },
    ]);
    vi.mocked(getMyMembershipRequests).mockResolvedValue({ invitations: [], sentRequests: [] });
    vi.mocked(getClubGroups).mockResolvedValue([]);
    vi.mocked(getClubProfileMembers).mockResolvedValue([]);
    vi.mocked(getClubGroupPeople).mockResolvedValue({ membersByGroup: {}, athletes: [] });
    vi.mocked(getClubResources).mockResolvedValue([]);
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
          groups: [
            { id: "g-1", orgId: "org-1", name: "Avanzado", level: "Alto", objective: "Maratón", memberCount: 1 },
          ],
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
    expect(screen.getByText("Avanzado")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Eliminar grupo Avanzado" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Crear grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Directorio de clubes")).not.toBeInTheDocument();
  });

  it("loads and renders Manager sections, with the directory link, when the user is Manager of the selected club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "manager", isLastManager: true },
    ]);
    vi.mocked(getManagerClubData).mockResolvedValue(MANAGER_DATA);

    render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_A_ID }) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(getManagerClubData).toHaveBeenCalledWith(CLUB_A_ID);
    expect(screen.getByRole("heading", { name: "Solicitudes pendientes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invitar al club" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Miembros del club" })).toBeInTheDocument();
    expect(getClubGroups).toHaveBeenCalledWith(CLUB_A_ID);
    expect(getClubGroupPeople).toHaveBeenCalledWith(CLUB_A_ID);
    expect(screen.getByRole("heading", { name: "Grupos" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver todos los clubes" })).toHaveAttribute(
      "href",
      `/club?view=directory&orgId=${CLUB_A_ID}`,
    );
  });

  it("shows the directory to a Manager on ?view=directory without loading Manager data", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "manager", isLastManager: true },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ view: "directory", orgId: CLUB_A_ID }) }));

    expect(getManagerClubData).not.toHaveBeenCalled();
    expect(getClubGroupPeople).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Directorio de clubes" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver a mi club" })).toHaveAttribute(
      "href",
      `/club?orgId=${CLUB_A_ID}`,
    );
    expect(screen.queryByRole("heading", { name: "Solicitudes pendientes" })).not.toBeInTheDocument();
  });

  it("shows club header, the directory link, club profile members and no Manager controls for an Athlete", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "athlete", isLastManager: false },
    ]);
    vi.mocked(getClubProfileMembers).mockResolvedValue([
      {
        id: "user-mgr",
        nick: "Elena",
        image: null,
        role: "manager",
        joinedAt: new Date("2026-11-01T10:00:00Z"),
      },
      {
        id: "user-ath",
        nick: null,
        image: null,
        role: "athlete",
        joinedAt: new Date("2026-11-12T10:00:00Z"),
      },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_A_ID }) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(getManagerClubData).not.toHaveBeenCalled();
    expect(getClubProfileMembers).toHaveBeenCalledWith(CLUB_A_ID);
    expect(screen.getByRole("heading", { level: 1, name: CLUB_A.name })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver todos los clubes" })).toHaveAttribute(
      "href",
      `/club?view=directory&orgId=${CLUB_A_ID}`,
    );
    expect(screen.getByRole("heading", { name: "Miembros del club" })).toBeInTheDocument();
    const mgrRow = screen.getByText("Elena").closest("li")!;
    expect(within(mgrRow).getByText("Manager")).toBeInTheDocument();
    expect(within(mgrRow).getByRole("link", { name: "Ver perfil" })).toHaveAttribute(
      "href",
      `/club/members/user-mgr?orgId=${CLUB_A_ID}`,
    );
    expect(screen.getByText("Corredor del club")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expulsar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Solicitudes pendientes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invitar al club" })).not.toBeInTheDocument();
  });

  it("lists the Athlete's own Groups with level and objective", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "athlete", isLastManager: false },
    ]);
    vi.mocked(getClubGroups).mockResolvedValue([
      { id: "g-1", orgId: CLUB_A_ID, name: "Rápidos", level: "Avanzado", objective: "Bajar de 40 min en 10K", memberCount: 6 },
      { id: "g-2", orgId: CLUB_A_ID, name: "Veteranos", level: null, objective: null, memberCount: 3 },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_A_ID }) }));

    expect(getClubGroups).toHaveBeenCalledWith(CLUB_A_ID);
    expect(screen.getByRole("heading", { level: 2, name: "Mis grupos" })).toBeInTheDocument();
    const fast = screen.getByRole("heading", { level: 3, name: "Rápidos" }).closest("li")!;
    expect(within(fast).getByText(/Avanzado/)).toBeInTheDocument();
    expect(within(fast).getByText(/Bajar de 40 min en 10K/)).toBeInTheDocument();
    const veterans = screen.getByRole("heading", { level: 3, name: "Veteranos" }).closest("li")!;
    expect(within(veterans).queryByText(/Nivel/)).not.toBeInTheDocument();
    expect(within(veterans).queryByText(/Objetivo/)).not.toBeInTheDocument();
  });

  it("tells an Athlete without Groups that the Manager will add them to one", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_A_ID }) }));

    expect(screen.getByText("Todavía no estás en ningún grupo")).toBeInTheDocument();
  });

  describe("Club Resources (#415)", () => {
    const RESOURCE_ID = "33333333-3333-4333-8333-333333333333";

    beforeEach(() => {
      vi.mocked(getManagerClubData).mockResolvedValue(MANAGER_DATA);
      vi.mocked(getClubResources).mockResolvedValue([
        { id: RESOURCE_ID, name: "guia.pdf", sizeBytes: 20_480, createdAt: new Date("2026-12-01T10:00:00Z") },
      ]);
    });

    async function renderAs(role: "manager" | "athlete") {
      vi.mocked(getMyClubs).mockResolvedValue([
        { orgId: CLUB_A_ID, name: CLUB_A.name, role, isLastManager: false },
      ]);
      render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_A_ID }) }));
      return within(screen.getByRole("region", { name: "Recursos del club" }));
    }

    it.each(["manager", "athlete"] as const)("shows the resources of the club to its %s", async (role) => {
      const section = await renderAs(role);

      expect(getClubResources).toHaveBeenCalledWith(CLUB_A_ID);
      expect(section.getByText("guia.pdf")).toBeInTheDocument();
      expect(section.getByRole("link", { name: "Ver" })).toHaveAttribute(
        "href",
        `/api/orgs/${CLUB_A_ID}/resources/${RESOURCE_ID}`,
      );
    });

    it("lets the Manager upload and delete", async () => {
      const section = await renderAs("manager");

      expect(section.getByRole("button", { name: "Subir PDF" })).toBeInTheDocument();
      expect(section.getByRole("button", { name: "Borrar" })).toBeInTheDocument();
    });

    it("only lets the Athlete read", async () => {
      const section = await renderAs("athlete");

      expect(section.queryByRole("button")).not.toBeInTheDocument();
    });
  });

  it("shows the directory, Miembro badge and Volver a mi club to an Athlete on ?view=directory", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ view: "directory", orgId: CLUB_A_ID }) }));

    expect(screen.getByRole("link", { name: "Volver a mi club" })).toHaveAttribute(
      "href",
      `/club?orgId=${CLUB_A_ID}`,
    );

    const memberRow = screen.getByText("Club Norte").closest("li")!;
    expect(within(memberRow).getByText("Miembro")).toBeInTheDocument();

    const openRow = screen.getByText("Club Sur").closest("li")!;
    expect(within(openRow).getByRole("button", { name: "Solicitar" })).toBeInTheDocument();
  });

  it("shows the join directory without Volver a mi club for a non-admin user without a club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([]);

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(getAdminClubWorkspace).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Volver a mi club" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Club" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Directorio de clubes" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Solicitar" })).toHaveLength(2);
  });

  describe("with two clubs and ?orgId on the second one", () => {
    const CLUB_B = { ...CLUB_A, id: CLUB_B_ID, name: "Club Sur", description: "Series en pista" };
    const TWO_CLUBS = [
      { orgId: CLUB_A_ID, name: CLUB_A.name, role: "athlete" as const, isLastManager: false },
      { orgId: CLUB_B_ID, name: CLUB_B.name, role: "athlete" as const, isLastManager: false },
    ];

    beforeEach(() => {
      vi.mocked(getMyClubs).mockResolvedValue(TWO_CLUBS);
      vi.mocked(getOrganizationPage).mockImplementation(async (orgId: string) =>
        orgId === CLUB_B_ID ? CLUB_B : CLUB_A,
      );
    });

    it("shows the selected club and links the directory with that club", async () => {
      render(await ClubPage({ searchParams: Promise.resolve({ orgId: CLUB_B_ID }) }));

      expect(getOrganizationPage).toHaveBeenCalledWith(CLUB_B_ID);
      expect(getOrganizationPage).not.toHaveBeenCalledWith(CLUB_A_ID);
      expect(screen.getByRole("heading", { level: 1, name: "Club Sur" })).toBeInTheDocument();
      expect(screen.getByLabelText("Club activo")).toHaveValue(CLUB_B_ID);
      expect(screen.getByRole("link", { name: "Ver todos los clubes" })).toHaveAttribute(
        "href",
        `/club?view=directory&orgId=${CLUB_B_ID}`,
      );
    });

    it("uses the first value when orgId arrives as an array", async () => {
      render(await ClubPage({ searchParams: Promise.resolve({ orgId: [CLUB_B_ID, CLUB_A_ID] }) }));

      expect(getOrganizationPage).toHaveBeenCalledWith(CLUB_B_ID);
      expect(screen.getByRole("heading", { level: 1, name: "Club Sur" })).toBeInTheDocument();
    });

    it("trims whitespace around orgId", async () => {
      render(await ClubPage({ searchParams: Promise.resolve({ orgId: `  ${CLUB_B_ID}  ` }) }));

      expect(getOrganizationPage).toHaveBeenCalledWith(CLUB_B_ID);
      expect(screen.getByRole("heading", { level: 1, name: "Club Sur" })).toBeInTheDocument();
    });

    it("falls back to the first club when orgId is empty or unknown", async () => {
      render(await ClubPage({ searchParams: Promise.resolve({ orgId: "   " }) }));
      expect(getOrganizationPage).toHaveBeenLastCalledWith(CLUB_A_ID);

      render(await ClubPage({ searchParams: Promise.resolve({ orgId: "not-a-club" }) }));
      expect(getOrganizationPage).toHaveBeenLastCalledWith(CLUB_A_ID);
    });

    it("keeps the selected club in Volver a mi club and the Miembro badges on the directory", async () => {
      render(await ClubPage({ searchParams: Promise.resolve({ view: "directory", orgId: CLUB_B_ID }) }));

      expect(screen.getByRole("link", { name: "Volver a mi club" })).toHaveAttribute(
        "href",
        `/club?orgId=${CLUB_B_ID}`,
      );
      for (const name of ["Club Norte", "Club Sur"]) {
        const row = screen.getByText(name).closest("li")!;
        expect(within(row).getByText("Miembro")).toBeInTheDocument();
      }
    });
  });
});
