import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ClubDirectory } from "@/components/club/ClubDirectory";

vi.mock("@/lib/org/actions", () => ({
  requestToJoinAction: vi.fn(),
}));

const CLUB_MEMBER_ID = "11111111-1111-4111-8111-111111111111";
const CLUB_OPEN_ID = "22222222-2222-4222-8222-222222222222";

const CLUBS = [
  { id: CLUB_MEMBER_ID, name: "Club Propio", description: null, deleteAt: null, memberCount: 4 },
  { id: CLUB_OPEN_ID, name: "Club Abierto", description: "Entrenos de grupo", deleteAt: null, memberCount: 2 },
];

describe("ClubDirectory", () => {
  it("shows Miembro badge on member clubs and Solicitar on others", () => {
    render(
      <ClubDirectory
        clubs={CLUBS}
        pending={new Map()}
        memberClubIds={new Set([CLUB_MEMBER_ID])}
      />,
    );

    const memberRow = screen.getByText("Club Propio").closest("li")!;
    expect(within(memberRow).getByText("Miembro")).toBeInTheDocument();
    expect(within(memberRow).queryByRole("button", { name: "Solicitar" })).not.toBeInTheDocument();

    const openRow = screen.getByText("Club Abierto").closest("li")!;
    expect(within(openRow).getByRole("button", { name: "Solicitar" })).toBeInTheDocument();
  });

  it("shows why a club cannot be asked to join: scheduled deletion, received invitation or pending request", () => {
    const DELETING_ID = "33333333-3333-4333-8333-333333333333";
    const INVITING_ID = "44444444-4444-4444-8444-444444444444";
    const ASKED_ID = "55555555-5555-4555-8555-555555555555";
    const request = (orgId: string, orgName: string, kind: "invite" | "request") => ({
      id: `request-${orgId}`,
      orgId,
      orgName,
      kind,
      status: "pending" as const,
      createdAt: new Date("2026-11-20T10:00:00Z"),
    });

    render(
      <ClubDirectory
        clubs={[
          { id: DELETING_ID, name: "Club Cerrando", description: null, deleteAt: new Date("2026-12-20T10:00:00Z"), memberCount: 1 },
          { id: INVITING_ID, name: "Club Invitante", description: null, deleteAt: null, memberCount: 3 },
          { id: ASKED_ID, name: "Club Solicitado", description: null, deleteAt: null, memberCount: 6 },
        ]}
        pending={
          new Map([
            [INVITING_ID, request(INVITING_ID, "Club Invitante", "invite")],
            [ASKED_ID, request(ASKED_ID, "Club Solicitado", "request")],
          ])
        }
      />,
    );

    const deletingRow = screen.getByText("Club Cerrando").closest("li")!;
    expect(within(deletingRow).getByText("Borrado programado")).toBeInTheDocument();
    expect(within(deletingRow).queryByRole("button", { name: "Solicitar" })).not.toBeInTheDocument();

    const invitingRow = screen.getByText("Club Invitante").closest("li")!;
    expect(within(invitingRow).getByText("Invitación recibida")).toBeInTheDocument();
    expect(within(invitingRow).queryByRole("button", { name: "Solicitar" })).not.toBeInTheDocument();

    const askedRow = screen.getByText("Club Solicitado").closest("li")!;
    expect(within(askedRow).getByText("Solicitud pendiente")).toBeInTheDocument();
    expect(within(askedRow).queryByRole("button", { name: "Solicitar" })).not.toBeInTheDocument();
  });
});
