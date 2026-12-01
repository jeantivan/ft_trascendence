import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClubInvitationsSection } from "@/components/club/ClubInvitationsSection";
import { inviteByEmailAction, revokeInvitationAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  inviteByEmailAction: vi.fn(),
  revokeInvitationAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "22222222-2222-4222-8222-222222222222";

const INVITATIONS = [
  {
    requestId: REQUEST_ID,
    userId: "00000000-0000-4000-8000-000000000004",
    email: "invitado@demo.local",
    nick: "Carlos",
    createdAt: new Date("2026-11-20T10:00:00Z"),
  },
];

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ClubInvitationsSection", () => {
  it("submits email, shows neutral feedback and clears input on success", async () => {
    vi.mocked(inviteByEmailAction).mockResolvedValue({
      success: true,
      message: "Si existe una cuenta activa con ese correo y aún no forma parte del club, recibirá la invitación.",
    });

    render(
      <ClubInvitationsSection
        orgId={ORG_ID}
        deletionScheduled={false}
        pendingInvitations={INVITATIONS}
      />,
    );

    const input = screen.getByLabelText("Correo electrónico") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "nuevo@demo.local" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar invitación" }));
    });

    const [, , formData] = vi.mocked(inviteByEmailAction).mock.calls[0];
    expect(formData.get("email")).toBe("nuevo@demo.local");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Si existe una cuenta activa con ese correo y aún no forma parte del club, recibirá la invitación.",
    );
    expect(input.value).toBe("");
  });

  it("keeps typed email and renders an error Alert when validation fails", async () => {
    vi.mocked(inviteByEmailAction).mockResolvedValue({
      success: false,
      error: "Introduce un correo electrónico válido",
    });

    render(
      <ClubInvitationsSection
        orgId={ORG_ID}
        deletionScheduled={false}
        pendingInvitations={[]}
      />,
    );

    const input = screen.getByLabelText("Correo electrónico") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "mal-formato" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar invitación" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Introduce un correo electrónico válido");
    expect(input.value).toBe("mal-formato");
  });

  it("disables new invitations when club deletion is scheduled", () => {
    render(
      <ClubInvitationsSection
        orgId={ORG_ID}
        deletionScheduled={true}
        pendingInvitations={[]}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("borrado programado");
    expect(screen.getByLabelText("Correo electrónico")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Enviar invitación" })).toBeDisabled();
  });

  it("revokes a pending sent invitation and shows an error if already resolved", async () => {
    vi.mocked(revokeInvitationAction).mockResolvedValue({
      success: false,
      error: "La solicitud ya está resuelta",
    });

    render(
      <ClubInvitationsSection
        orgId={ORG_ID}
        deletionScheduled={false}
        pendingInvitations={INVITATIONS}
      />,
    );

    const row = screen.getByText("Carlos (invitado@demo.local)").closest("li")!;
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Revocar" }));
    });

    const [calledOrgId, , formData] = vi.mocked(revokeInvitationAction).mock.calls[0];
    expect(calledOrgId).toBe(ORG_ID);
    expect(formData.get("requestId")).toBe(REQUEST_ID);
    expect(within(row).getByRole("alert")).toHaveTextContent("La solicitud ya está resuelta");
  });
});
