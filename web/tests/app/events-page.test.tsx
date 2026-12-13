import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EventsPage from "@/app/(app)/events/page";
import type { EventMemberView } from "@/lib/events/contracts";
import { getEventsPage, type EventsPageData } from "@/lib/events/queries";
import type { UserClub } from "@/lib/org/organization-repository";

const push = vi.hoisted(() => vi.fn());

// ClubSelector moves with the router, and there is no Next.js here
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));
// Fake read: what getEventsPage decides (club, windows, roles) is checked in
// tests/unit/events/queries.test.ts. Here, only what the page shows with its answer
vi.mock("@/lib/events/queries", () => ({
  getEventsPage: vi.fn(),
}));
// The cards and the form import the Server Actions; none is called here
vi.mock("@/lib/events/actions", () => ({
  createEventAction: vi.fn(),
  requestSpotAction: vi.fn(),
  withdrawSpotAction: vi.fn(),
}));

const CLUB_A: UserClub = {
  orgId: "11111111-1111-4111-8111-111111111111",
  name: "Madrid Runners",
  role: "manager",
  isLastManager: true,
};
const CLUB_B: UserClub = {
  orgId: "22222222-2222-4222-8222-222222222222",
  name: "Retiro Trail",
  role: "athlete",
  isLastManager: false,
};

// 08:30 UTC: 09:30 in Madrid, 08:30 in the Canary Islands
const UPCOMING: EventMemberView = {
  id: "33333333-3333-4333-8333-333333333333",
  orgId: CLUB_B.orgId,
  title: "Rodaje del domingo",
  location: "Parque del Retiro",
  startsAt: new Date("2026-12-13T08:30:00.000Z"),
  sessionId: null,
  cancelledAt: null,
  approvedCount: 3,
  mySpotRequest: null,
};
const RECENT: EventMemberView = {
  ...UPCOMING,
  id: "44444444-4444-4444-8444-444444444444",
  title: "Series en pista",
  startsAt: new Date("2026-12-01T18:00:00.000Z"),
  mySpotRequest: "approved",
};

// What getEventsPage answers to an Athlete of CLUB_B, the second club: the page must show
// the active one, not the first. satisfies keeps status as "ok", so other tests can copy it
const ATHLETE_PAGE = {
  status: "ok",
  clubs: [CLUB_A, CLUB_B],
  activeClub: CLUB_B,
  timezone: "Atlantic/Canary",
  role: "athlete",
  upcoming: [UPCOMING],
  recent: [RECENT],
  templateSessions: [],
} satisfies EventsPageData;

beforeEach(() => {
  vi.resetAllMocks();
});

describe("/events page", () => {
  // Without a membership (the Admin too) there is nothing to show: a way to find a club
  it("shows the empty state with a link to /club when the user has no club", async () => {
    vi.mocked(getEventsPage).mockResolvedValue({ status: "no-club" });

    render(await EventsPage({ searchParams: Promise.resolve({}) }));

    expect(getEventsPage).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole("heading", { level: 1, name: "Eventos" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No perteneces a ningún club activo" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explorar clubes" })).toHaveAttribute("href", "/club");
  });

  it("shows the Athlete the club selector and the two sections, without the form", async () => {
    vi.mocked(getEventsPage).mockResolvedValue(ATHLETE_PAGE);

    render(await EventsPage({ searchParams: Promise.resolve({ orgId: CLUB_B.orgId }) }));

    expect(getEventsPage).toHaveBeenCalledWith(CLUB_B.orgId);
    // The selector stays on /events: another path would take the user to another page
    const selector = screen.getByLabelText("Club activo");
    expect(selector).toHaveValue(CLUB_B.orgId);
    fireEvent.change(selector, { target: { value: CLUB_A.orgId } });
    expect(push).toHaveBeenCalledWith(`/events?orgId=${CLUB_A.orgId}`);

    // Próximos: the Athlete can ask for a spot, and the time is on the club's clock
    const upcoming = screen.getByRole("region", { name: "Próximos" });
    expect(within(upcoming).getByRole("heading", { level: 3, name: "Rodaje del domingo" })).toBeInTheDocument();
    expect(within(upcoming).getByText("dom 13 dic · 08:30")).toBeInTheDocument();
    expect(within(upcoming).getByRole("button", { name: "Solicitar Plaza" })).toBeInTheDocument();
    // Pasados: the Event has started. The admitted Athlete's label changes, without buttons
    const recent = screen.getByRole("region", { name: "Pasados" });
    expect(within(recent).getByText("Evento realizado")).toBeInTheDocument();
    expect(within(recent).queryByRole("button")).not.toBeInTheDocument();
    // Only the Manager creates Events (event.write)
    expect(screen.queryByRole("heading", { name: "Crear Event" })).not.toBeInTheDocument();
  });

  // EmptyState is only for the page without a club: an empty section is one line of text
  it("says so in each section when it has no Events", async () => {
    vi.mocked(getEventsPage).mockResolvedValue({ ...ATHLETE_PAGE, upcoming: [], recent: [] });

    render(await EventsPage({ searchParams: Promise.resolve({}) }));

    const upcoming = screen.getByRole("region", { name: "Próximos" });
    expect(within(upcoming).getByText("No hay Events en las próximas 8 semanas")).toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "Pasados" });
    expect(within(recent).getByText("No hubo Events en las últimas 4 semanas")).toBeInTheDocument();
  });

  // DESIGN.md's Kinetic Glow goes to the next upcoming Event: a cancelled one is not next,
  // and nothing in Pasados is
  it("makes only the next Event that goes ahead glow", async () => {
    const cancelled = {
      ...UPCOMING,
      id: "66666666-6666-4666-8666-666666666666",
      startsAt: new Date("2026-12-10T08:30:00.000Z"),
      cancelledAt: new Date("2026-12-09T12:00:00.000Z"),
    };
    const later = { ...UPCOMING, id: "77777777-7777-4777-8777-777777777777", startsAt: new Date("2026-12-20T08:30:00.000Z") };
    vi.mocked(getEventsPage).mockResolvedValue({ ...ATHLETE_PAGE, upcoming: [cancelled, UPCOMING, later] });

    render(await EventsPage({ searchParams: Promise.resolve({}) }));

    // Each <li> holds one card: the glow is on the card, its first child
    const upcoming = within(screen.getByRole("region", { name: "Próximos" })).getAllByRole("listitem");
    expect(upcoming[0].firstElementChild).not.toHaveClass("shadow-kinetic-glow");
    expect(upcoming[1].firstElementChild).toHaveClass("shadow-kinetic-glow");
    expect(upcoming[2].firstElementChild).not.toHaveClass("shadow-kinetic-glow");
    const recent = within(screen.getByRole("region", { name: "Pasados" })).getByRole("listitem");
    expect(recent.firstElementChild).not.toHaveClass("shadow-kinetic-glow");
  });

  // Only the Manager creates Events (event.write), with the Template Sessions getEventsPage
  // gives them already written on the server
  it("gives the Manager the form, with the club's Template Sessions", async () => {
    const session = { id: "55555555-5555-4555-8555-555555555555", label: "mié 9 dic · Rodaje · Grupo Norte" };
    vi.mocked(getEventsPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      activeClub: CLUB_A,
      role: "manager",
      templateSessions: [session],
    });

    render(await EventsPage({ searchParams: Promise.resolve({ orgId: CLUB_A.orgId }) }));

    expect(screen.getByRole("heading", { level: 2, name: "Crear Event" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: session.label })).toBeInTheDocument();
  });
});
