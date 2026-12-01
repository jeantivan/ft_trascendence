import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ClubHeader } from "@/components/club/ClubHeader";

vi.mock("@/lib/org/actions", () => ({
  leaveClubAction: vi.fn(),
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

describe("ClubHeader", () => {
  it("renders club name, description, timezone, Manager badge and LeaveClubButton", () => {
    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: "Salidas por el parque",
          timezone: "Europe/Madrid",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "manager",
          isLastManager: true,
        }}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Club Norte" })).toBeInTheDocument();
    expect(screen.getByText("Manager")).toBeInTheDocument();
    expect(screen.getByText("Salidas por el parque")).toBeInTheDocument();
    expect(screen.getByText("Zona horaria: Europe/Madrid")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abandonar club" })).toBeInTheDocument();
  });

  it("renders Atleta badge and omits description when null", () => {
    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Sur",
          description: null,
          timezone: "UTC",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Sur",
          role: "athlete",
          isLastManager: false,
        }}
      />,
    );

    expect(screen.getByText("Atleta")).toBeInTheDocument();
    expect(screen.getByText("Zona horaria: UTC")).toBeInTheDocument();
    expect(screen.queryByText("Salidas por el parque")).not.toBeInTheDocument();
  });
});
