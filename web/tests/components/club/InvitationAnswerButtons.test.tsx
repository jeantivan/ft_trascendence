import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvitationAnswerButtons } from "@/components/club/InvitationAnswerButtons";
import { answerInvitationAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  answerInvitationAction: vi.fn(),
}));

const REQUEST_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("InvitationAnswerButtons", () => {
  it("submits decision=accept and disables both buttons while pending", async () => {
    let resolveAction!: (value: { success: true }) => void;
    vi.mocked(answerInvitationAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<InvitationAnswerButtons requestId={REQUEST_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Aceptar" }));
    });

    expect(answerInvitationAction).toHaveBeenCalledTimes(1);
    const [, formData] = vi.mocked(answerInvitationAction).mock.calls[0];
    expect(formData.get("requestId")).toBe(REQUEST_ID);
    expect(formData.get("decision")).toBe("accept");

    expect(screen.getByRole("button", { name: "Aceptar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Rechazar" })).toBeDisabled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Aceptar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Rechazar" })).toBeEnabled();
  });

  it("submits decision=reject and displays error Alert on failure", async () => {
    vi.mocked(answerInvitationAction).mockResolvedValue({
      success: false,
      error: "La solicitud ya no existe",
    });

    render(<InvitationAnswerButtons requestId={REQUEST_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rechazar" }));
    });

    const [, formData] = vi.mocked(answerInvitationAction).mock.calls[0];
    expect(formData.get("requestId")).toBe(REQUEST_ID);
    expect(formData.get("decision")).toBe("reject");
    expect(screen.getByRole("alert")).toHaveTextContent("La solicitud ya no existe");
  });
});
