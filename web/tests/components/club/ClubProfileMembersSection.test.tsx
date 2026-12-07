import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClubProfileMembersSection } from "@/components/club/ClubProfileMembersSection";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

describe("ClubProfileMembersSection", () => {
  it("renders members with avatar, nick fallback, role badge and profile link without email", () => {
    const members = [
      {
        id: "user-1",
        nick: "Clara",
        image: "/api/files/avatar-1",
        role: "manager" as const,
        joinedAt: new Date("2026-11-01T10:00:00Z"),
      },
      {
        id: "user-2",
        nick: "   ",
        image: null,
        role: "athlete" as const,
        joinedAt: new Date("2026-11-05T10:00:00Z"),
      },
    ];

    render(<ClubProfileMembersSection orgId={ORG_ID} members={members} />);

    expect(screen.getByRole("heading", { name: "Miembros del club" })).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();

    const firstRow = screen.getByText("Clara").closest("li")!;
    expect(within(firstRow).getByText("Manager")).toBeInTheDocument();
    expect(within(firstRow).getByRole("link", { name: "Ver perfil" })).toHaveAttribute(
      "href",
      `/club/members/user-1?orgId=${ORG_ID}`,
    );
    expect(firstRow.querySelector("img")).toHaveAttribute("src", "/api/files/avatar-1");

    const secondRow = screen.getByText("Corredor del club").closest("li")!;
    expect(within(secondRow).getByText("Atleta")).toBeInTheDocument();
    expect(within(secondRow).getByRole("link", { name: "Ver perfil" })).toHaveAttribute(
      "href",
      `/club/members/user-2?orgId=${ORG_ID}`,
    );
  });

  it("renders an empty message when the club has no members", () => {
    render(<ClubProfileMembersSection orgId={ORG_ID} members={[]} />);

    expect(screen.getByText("Este club aún no tiene miembros registrados")).toBeInTheDocument();
  });
});
