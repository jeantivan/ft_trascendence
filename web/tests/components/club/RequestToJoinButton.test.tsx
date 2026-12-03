import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestToJoinButton } from "@/components/club/RequestToJoinButton";
import { requestToJoinAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  requestToJoinAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("RequestToJoinButton", () => {
  it("submits with the bound orgId and disables with pending label while running", async () => {
    let resolveAction!: (value: { success: true }) => void;
    vi.mocked(requestToJoinAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<RequestToJoinButton orgId={ORG_ID} />);

    const button = screen.getByRole("button", { name: "Solicitar" });
    expect(button).toBeEnabled();

    await act(async () => {
      fireEvent.click(button);
    });

    expect(requestToJoinAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requestToJoinAction).mock.calls[0][0]).toBe(ORG_ID);
    const pendingButton = screen.getByRole("button", { name: "Solicitando..." });
    expect(pendingButton).toBeDisabled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Solicitar" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an error Alert when requestToJoinAction fails", async () => {
    vi.mocked(requestToJoinAction).mockResolvedValue({
      success: false,
      error: "El club tiene el borrado programado",
    });

    render(<RequestToJoinButton orgId={ORG_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Solicitar" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("El club tiene el borrado programado");
  });
});
