import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IncomingRequestActions } from "@/components/contacts/IncomingRequestActions";
import { acceptContactAction, rejectContactAction, type ContactActionResult } from "@/lib/social/actions";

vi.mock("@/lib/social/actions", () => ({
  acceptContactAction: vi.fn(),
  rejectContactAction: vi.fn(),
}));

const REQUESTER_ID = "00000000-0000-4000-8000-000000000003";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("IncomingRequestActions", () => {
  it("accepts the requester and disables both buttons while it runs (#238)", async () => {
    let resolveAction!: (value: ContactActionResult) => void;
    vi.mocked(acceptContactAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    render(<IncomingRequestActions userId={REQUESTER_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Aceptar" }));
    });

    expect(acceptContactAction).toHaveBeenCalledWith({ userId: REQUESTER_ID });
    expect(screen.getByRole("button", { name: "Aceptando..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Rechazar" })).toBeDisabled();

    // A click on the other one while it runs sends nothing
    fireEvent.click(screen.getByRole("button", { name: "Rechazar" }));
    expect(rejectContactAction).not.toHaveBeenCalled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Aceptar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Rechazar" })).toBeEnabled();
  });

  it("shows the action's error once, under both buttons", async () => {
    vi.mocked(rejectContactAction).mockResolvedValue({ success: false, error: "La solicitud ya no existe" });
    render(<IncomingRequestActions userId={REQUESTER_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rechazar" }));
    });

    expect(rejectContactAction).toHaveBeenCalledWith({ userId: REQUESTER_ID });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("La solicitud ya no existe");
    expect(screen.getByRole("button", { name: "Aceptar" })).toBeEnabled();
  });
});
