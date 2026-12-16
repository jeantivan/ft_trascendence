import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EventCard } from "@/components/events/EventCard";
import type { EventMemberView } from "@/lib/events/contracts";

// The card holds SpotRequestButton, which imports the Server Actions. Not called here: what
// the button sends is checked in SpotRequestButton.test.tsx
vi.mock("@/lib/events/actions", () => ({
  requestSpotAction: vi.fn(),
  withdrawSpotAction: vi.fn(),
}));

// The labels a Spot Request can show on the card: three before the Event starts, one after
const SPOT_LABELS = ["Plaza Solicitada", "Plaza Confirmada", "Sin plaza", "Evento realizado"];

// An upcoming Event as getEventsPage gives it. 08:30 UTC is 09:30 in Madrid in December
const EVENT: EventMemberView = {
  id: "22222222-2222-4222-8222-222222222222",
  orgId: "11111111-1111-4111-8111-111111111111",
  title: "Rodaje del domingo",
  location: "Parque del Retiro",
  startsAt: new Date("2026-12-13T08:30:00.000Z"),
  sessionId: null,
  cancelledAt: null,
  approvedCount: 3,
  mySpotRequest: null,
};

describe("EventCard", () => {
  // The time on the club's clock, as the Manager typed it. Only how many are coming, never
  // who (#2), and no capacity: Events have none
  it("shows the title, the start on the club's clock, the place and how many are coming", () => {
    render(<EventCard event={EVENT} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    expect(screen.getByRole("heading", { level: 3, name: "Rodaje del domingo" })).toBeInTheDocument();
    const timeElement = screen.getByText("dom 13 dic · 09:30");
    expect(timeElement).toBeInTheDocument();
    expect(timeElement.parentElement?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText("Parque del Retiro")).toBeInTheDocument();
    expect(screen.getByText("3 apuntados")).toBeInTheDocument();
  });

  // Only the title is the link, not the whole card: the card holds a button, and a button inside
  // a link is not valid HTML. The exact name fails if the link wraps more than the title
  it("links the title to the Event page", () => {
    render(<EventCard event={EVENT} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    const link = screen.getByRole("link", { name: "Rodaje del domingo" });
    expect(link).toHaveAttribute("href", "/events/22222222-2222-4222-8222-222222222222");
  });

  it("writes one person coming in the singular", () => {
    render(<EventCard event={{ ...EVENT, approvedCount: 1 }} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    expect(screen.getByText("1 apuntado")).toBeInTheDocument();
  });

  // One row per state, as in DESIGN.md. Withdrawn is as if there were none: the Athlete can
  // ask again (CONTEXT.md). Rejected: Jean's answer pending in #349, proposal "Sin plaza"
  it.each([
    { spot: null, labels: [], buttons: ["Solicitar Plaza"] },
    { spot: "withdrawn", labels: [], buttons: ["Solicitar Plaza"] },
    { spot: "pending", labels: ["Plaza Solicitada"], buttons: ["Retirar solicitud"] },
    { spot: "approved", labels: ["Plaza Confirmada"], buttons: ["Retirar solicitud"] },
    { spot: "rejected", labels: ["Sin plaza"], buttons: [] },
  ] as const)("with a $spot Spot Request, shows the Athlete $labels and $buttons", ({ spot, labels, buttons }) => {
    render(<EventCard event={{ ...EVENT, mySpotRequest: spot }} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    const shownLabels = SPOT_LABELS.filter((label) => screen.queryByText(label) !== null);
    expect(shownLabels).toEqual(labels);
    const shownButtons = screen.queryAllByRole("button").map((button) => button.textContent);
    expect(shownButtons).toEqual(buttons);
  });

  // Only the Athlete asks for a spot (spotRequest.request): the Manager has none in their club
  it("gives the Manager no spot buttons", () => {
    render(<EventCard event={EVENT} timezone="Europe/Madrid" role="manager" started={false} next={false} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // A cancelled Event stays in its place, marked, so nobody turns up. Only "Cancelado": a spot
  // in an Event that will not happen means nothing, and there is nothing to ask for or withdraw
  it("marks a cancelled Event and gives the Athlete no spot label or buttons", () => {
    const cancelled: EventMemberView = {
      ...EVENT,
      cancelledAt: new Date("2026-12-10T10:00:00.000Z"),
      mySpotRequest: "approved",
    };
    render(<EventCard event={cancelled} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    expect(screen.getByText("Cancelado")).toBeInTheDocument();
    expect(screen.queryByText("Plaza Confirmada")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("does not mark an Event that goes ahead as cancelled", () => {
    render(<EventCard event={EVENT} timezone="Europe/Madrid" role="athlete" started={false} next={false} />);

    expect(screen.queryByText("Cancelado")).not.toBeInTheDocument();
  });

  // Pasados: nothing can change any more (CONTEXT.md), so no buttons. Only an admitted Athlete
  // keeps a label: a pending request will never be decided
  it.each([
    { spot: null, labels: [] },
    { spot: "withdrawn", labels: [] },
    { spot: "pending", labels: [] },
    { spot: "approved", labels: ["Evento realizado"] },
    { spot: "rejected", labels: [] },
  ] as const)("once the Event has started, with a $spot Spot Request, shows the Athlete $labels and no buttons", ({ spot, labels }) => {
    render(<EventCard event={{ ...EVENT, mySpotRequest: spot }} timezone="Europe/Madrid" role="athlete" started={true} next={false} />);

    const shownLabels = SPOT_LABELS.filter((label) => screen.queryByText(label) !== null);
    expect(shownLabels).toEqual(labels);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // DESIGN.md's volt check is a spot in an Event to come: once it is over, grey and no icon
  it("shows Evento realizado in grey, without the check", () => {
    render(
      <EventCard event={{ ...EVENT, mySpotRequest: "approved" }} timezone="Europe/Madrid" role="athlete" started={true} next={false} />,
    );

    const badge = screen.getByText("Evento realizado");
    expect(badge).toHaveClass("text-text-secondary");
    expect(badge.querySelector("svg")).toBeNull();
  });
});
