import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LeaveClubButton } from "@/components/club/LeaveClubButton";
import { leaveClubAction } from "@/lib/org/actions";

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

beforeEach(() => {
  vi.resetAllMocks();
});

describe("LeaveClubButton", () => {
  it("opens the confirmation modal and shows the last-manager warning when applicable", () => {
    render(<LeaveClubButton orgId={ORG_ID} clubName="Club Norte" isLastManager={true} />);

    fireEvent.click(screen.getByRole("button", { name: "Abandonar club" }));

    const dialog = screen.getByRole("dialog", { name: "Abandonar Club Norte" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("Eres el único Manager de este club");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    expect(leaveClubAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Abandonar Club Norte" })).not.toBeInTheDocument();
  });

  it("hides the last-manager warning when isLastManager is false and disables while leaving", async () => {
    let resolveLeave!: (value: { success: true }) => void;
    vi.mocked(leaveClubAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLeave = resolve;
        }),
    );

    render(<LeaveClubButton orgId={ORG_ID} clubName="Club Norte" isLastManager={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Abandonar club" }));

    const dialog = screen.getByRole("dialog", { name: "Abandonar Club Norte" });
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();

    act(() => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Abandonar" }));
    });

    expect(within(dialog).getByRole("button", { name: "Saliendo..." })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancelar" })).toBeDisabled();

    await act(async () => {
      resolveLeave({ success: true });
    });

    expect(leaveClubAction).toHaveBeenCalledWith(ORG_ID);
    expect(screen.queryByRole("dialog", { name: "Abandonar Club Norte" })).not.toBeInTheDocument();
  });

  it("keeps the modal open with an error Alert when leaving fails", async () => {
    vi.mocked(leaveClubAction).mockRejectedValue(new Error("network"));

    render(<LeaveClubButton orgId={ORG_ID} clubName="Club Norte" isLastManager={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Abandonar club" }));
    const dialog = screen.getByRole("dialog", { name: "Abandonar Club Norte" });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Abandonar" }));
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent("No se pudo abandonar el club.");
  });
});
