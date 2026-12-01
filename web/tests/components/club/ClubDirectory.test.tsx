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
});
