import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WithdrawRequestButton } from "@/components/club/WithdrawRequestButton";
import { withdrawRequestAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  withdrawRequestAction: vi.fn(),
}));

const REQUEST_ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("WithdrawRequestButton", () => {
  it("submits requestId and disables with Retirando... while pending", async () => {
    let resolveAction!: (value: { success: true }) => void;
    vi.mocked(withdrawRequestAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<WithdrawRequestButton requestId={REQUEST_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirar" }));
    });

    expect(withdrawRequestAction).toHaveBeenCalledTimes(1);
    const [, formData] = vi.mocked(withdrawRequestAction).mock.calls[0];
    expect(formData.get("requestId")).toBe(REQUEST_ID);
    expect(screen.getByRole("button", { name: "Retirando..." })).toBeDisabled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Retirar" })).toBeEnabled();
  });

  it("shows an error Alert when withdrawRequestAction fails", async () => {
    vi.mocked(withdrawRequestAction).mockResolvedValue({
      success: false,
      error: "La solicitud ya está resuelta",
    });

    render(<WithdrawRequestButton requestId={REQUEST_ID} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirar" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("La solicitud ya está resuelta");
  });
});
