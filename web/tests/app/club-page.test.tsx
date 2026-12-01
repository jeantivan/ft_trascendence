import { render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ClubPage from "@/app/(app)/club/page";
import { getCatalog, getMyClubs, getMyMembershipRequests, getOrganizationPage } from "@/lib/org/queries";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/org/queries", () => ({
  getCatalog: vi.fn(),
  getMyClubs: vi.fn(),
  getMyMembershipRequests: vi.fn(),
  getOrganizationPage: vi.fn(),
}));
vi.mock("@/lib/org/actions", () => ({
  leaveClubAction: vi.fn(),
  requestToJoinAction: vi.fn(),
  withdrawRequestAction: vi.fn(),
  answerInvitationAction: vi.fn(),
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

const CLUB_A = {
  id: CLUB_A_ID,
  name: "Club Norte",
  description: "Salidas suaves",
  timezone: "Europe/Madrid",
  deleteAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getOrganizationPage).mockResolvedValue(CLUB_A);
  vi.mocked(getCatalog).mockResolvedValue([
    { id: CLUB_A_ID, name: "Club Norte", description: "Salidas suaves", deleteAt: null, memberCount: 3 },
    { id: CLUB_B_ID, name: "Club Sur", description: "Series en pista", deleteAt: null, memberCount: 5 },
  ]);
  vi.mocked(getMyMembershipRequests).mockResolvedValue({ invitations: [], sentRequests: [] });
});

describe("/club directory navigation", () => {
  it("shows Ver todos los clubes preserving the selected org when the user belongs to a club", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: "Club Norte", role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ org: CLUB_A_ID }) }));

    expect(screen.getByRole("link", { name: "Ver todos los clubes" })).toHaveAttribute(
      "href",
      `/club?view=directory&org=${CLUB_A_ID}`,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Club Norte" })).toBeInTheDocument();
  });

  it("shows the directory, pending requests/invitations and Volver a mi club when ?view=directory", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([
      { orgId: CLUB_A_ID, name: "Club Norte", role: "athlete", isLastManager: false },
    ]);

    render(await ClubPage({ searchParams: Promise.resolve({ view: "directory", org: CLUB_A_ID }) }));

    expect(screen.getByRole("link", { name: "Volver a mi club" })).toHaveAttribute(
      "href",
      `/club?org=${CLUB_A_ID}`,
    );

    const memberRow = screen.getByText("Club Norte").closest("li")!;
    expect(within(memberRow).getByText("Miembro")).toBeInTheDocument();

    const openRow = screen.getByText("Club Sur").closest("li")!;
    expect(within(openRow).getByRole("button", { name: "Solicitar" })).toBeInTheDocument();
  });

  it("keeps the no-club view without Volver a mi club when the user has no memberships", async () => {
    vi.mocked(getMyClubs).mockResolvedValue([]);

    render(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(screen.queryByRole("link", { name: "Volver a mi club" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Club" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Solicitar" })).toHaveLength(2);
  });
});
