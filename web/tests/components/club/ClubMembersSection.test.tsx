import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubMembersSection } from "@/components/club/ClubMembersSection";
import { expelMemberAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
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

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const SELF_ID = "00000000-0000-4000-8000-000000000001";
const ATHLETE_ID = "00000000-0000-4000-8000-000000000002";

const MEMBERS = [
  {
    id: SELF_ID,
    email: "manager@demo.local",
    nick: "Marta",
    role: "manager" as const,
    joinedAt: new Date("2026-11-01T10:00:00Z"),
  },
  {
    id: ATHLETE_ID,
    email: "atleta@demo.local",
    nick: null,
    role: "athlete" as const,
    joinedAt: new Date("2026-11-10T10:00:00Z"),
  },
];

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ClubMembersSection", () => {
  it("shows members with role badges and hides Expulsar on the viewer's own row", () => {
    render(<ClubMembersSection orgId={ORG_ID} currentUserId={SELF_ID} members={MEMBERS} />);

    const selfRow = screen.getByText("Marta (manager@demo.local)").closest("li")!;
    expect(within(selfRow).getByText("Manager")).toBeInTheDocument();
    expect(within(selfRow).getByRole("link", { name: "Ver perfil" })).toHaveAttribute(
      "href",
      `/club/members/${SELF_ID}?orgId=${ORG_ID}`,
    );
    expect(within(selfRow).queryByRole("button", { name: "Expulsar" })).not.toBeInTheDocument();

    const athleteRow = screen.getByText("atleta@demo.local").closest("li")!;
    expect(within(athleteRow).getByText("Atleta")).toBeInTheDocument();
    expect(within(athleteRow).getByRole("link", { name: "Ver perfil" })).toHaveAttribute(
      "href",
      `/club/members/${ATHLETE_ID}?orgId=${ORG_ID}`,
    );
    expect(within(athleteRow).getByRole("button", { name: "Expulsar" })).toBeInTheDocument();
  });

  it("asks confirmation in a Modal and expels the chosen member", async () => {
    vi.mocked(expelMemberAction).mockResolvedValue({ success: true });
    render(<ClubMembersSection orgId={ORG_ID} currentUserId={SELF_ID} members={MEMBERS} />);

    fireEvent.click(screen.getByRole("button", { name: "Expulsar" }));

    const dialog = screen.getByRole("dialog", { name: "Expulsar miembro" });
    expect(dialog).toHaveTextContent("atleta@demo.local");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar expulsión" }));
    });

    expect(expelMemberAction).toHaveBeenCalledTimes(1);
    const [calledOrgId, , formData] = vi.mocked(expelMemberAction).mock.calls[0];
    expect(calledOrgId).toBe(ORG_ID);
    expect(formData.get("userId")).toBe(ATHLETE_ID);
    expect(screen.queryByRole("dialog", { name: "Expulsar miembro" })).not.toBeInTheDocument();
  });

  it("shows the action error inside the Modal and disables confirm buttons while pending", async () => {
    let resolveExpel!: (value: { success: false; error: string }) => void;
    vi.mocked(expelMemberAction).mockImplementation(
      () => new Promise((resolve) => {
        resolveExpel = resolve;
      }),
    );

    render(<ClubMembersSection orgId={ORG_ID} currentUserId={SELF_ID} members={MEMBERS} />);

    fireEvent.click(screen.getByRole("button", { name: "Expulsar" }));
    const dialog = screen.getByRole("dialog", { name: "Expulsar miembro" });

    act(() => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar expulsión" }));
    });

    expect(within(dialog).getByRole("button", { name: "Expulsando..." })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancelar" })).toBeDisabled();

    await act(async () => {
      resolveExpel({ success: false, error: "El usuario ya no es miembro del club" });
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent("El usuario ya no es miembro del club");
  });
});
