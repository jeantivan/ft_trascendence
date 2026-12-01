import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PendingInvitations } from "@/components/club/PendingInvitations";

vi.mock("@/lib/org/actions", () => ({
  answerInvitationAction: vi.fn(),
}));

const INVITATIONS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    orgId: "22222222-2222-4222-8222-222222222222",
    orgName: "Club Norte",
    kind: "invite" as const,
    status: "pending" as const,
    createdAt: new Date("2026-11-24T23:30:00Z"),
  },
];

describe("PendingInvitations", () => {
  it("renders nothing when there are no pending invitations", () => {
    const { container } = render(<PendingInvitations invitations={[]} />);

    expect(container.firstChild).toBeNull();
  });

  it("lists each invitation with club name, Madrid date and answer buttons", () => {
    render(<PendingInvitations invitations={INVITATIONS} />);

    expect(screen.getByRole("heading", { name: "Invitaciones recibidas" })).toBeInTheDocument();
    const row = screen.getByText("Club Norte").closest("li")!;
    expect(row).toHaveTextContent("Te invitó el 25/11/2026");
    expect(row.querySelector('input[name="requestId"]')).toHaveValue(INVITATIONS[0].id);
    expect(within(row).getByRole("button", { name: "Aceptar" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Rechazar" })).toBeInTheDocument();
  });
});
