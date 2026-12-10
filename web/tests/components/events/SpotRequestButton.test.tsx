import { act, fireEvent, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SpotRequestButton } from "@/components/events/SpotRequestButton";
import { requestSpotAction, withdrawSpotAction } from "@/lib/events/actions";
import { NextBoundary } from "../../support/next-boundary";

// Fake Server Actions: these tests check what the button sends and shows. What each action
// does is checked in tests/unit/events/actions.test.ts
vi.mock("@/lib/events/actions", () => ({
  requestSpotAction: vi.fn(),
  withdrawSpotAction: vi.fn(),
}));

const EVENT_ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("SpotRequestButton", () => {
  // #238 rule 1: a second click while the first is on its way finds the button disabled
  it("asks for a spot in its Event and stays disabled until the answer arrives", async () => {
    // The answer waits until the test lets it through, to look at the button meanwhile
    let resolveAction!: (value: { success: true }) => void;
    vi.mocked(requestSpotAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<SpotRequestButton eventId={EVENT_ID} action="request" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Solicitar Plaza" }));
    });

    expect(requestSpotAction).toHaveBeenCalledWith({ eventId: EVENT_ID });
    const pendingButton = screen.getByRole("button", { name: "Solicitando..." });
    expect(pendingButton).toBeDisabled();

    await act(async () => {
      fireEvent.click(pendingButton);
    });

    expect(requestSpotAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Solicitar Plaza" })).toBeEnabled();
  });

  // The action already turns each reason into its text (REASON_MESSAGES): the button shows it as is
  it("shows the text the action answers with", async () => {
    vi.mocked(requestSpotAction).mockResolvedValue({ success: false, error: "Este Event ya ha empezado" });

    render(<SpotRequestButton eventId={EVENT_ID} action="request" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Solicitar Plaza" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Este Event ya ha empezado");
  });

  // A network failure or a server error throws instead of answering: the user may try again
  it("shows a generic text when the action throws, and lets the user try again", async () => {
    vi.mocked(requestSpotAction)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ success: true });

    render(<SpotRequestButton eventId={EVENT_ID} action="request" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Solicitar Plaza" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo solicitar la plaza. Inténtalo de nuevo.");
    const button = screen.getByRole("button", { name: "Solicitar Plaza" });
    expect(button).toBeEnabled();

    await act(async () => {
      fireEvent.click(button);
    });

    // The second try went well: the old error does not stay on screen
    expect(requestSpotAction).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // The card shows this one to an Athlete whose Spot Request is pending or approved
  it("withdraws the Spot Request when it is the withdraw button", async () => {
    vi.mocked(withdrawSpotAction).mockResolvedValue({ success: true });

    render(<SpotRequestButton eventId={EVENT_ID} action="withdraw" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retirar solicitud" }));
    });

    expect(withdrawSpotAction).toHaveBeenCalledWith({ eventId: EVENT_ID });
    expect(requestSpotAction).not.toHaveBeenCalled();
  });

  // requireOrgRole redirects to /auth/signed-out when the session is gone or the Athlete is
  // blocked, and Next delivers that redirect by rejecting the action's promise
  it("lets Next's redirect through, without the generic text", async () => {
    // React reports what a boundary catches with console.error: silenced, it is expected here
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(requestSpotAction).mockImplementation(async () => redirect("/auth/signed-out"));
    render(
      <NextBoundary>
        <SpotRequestButton eventId={EVENT_ID} action="request" />
      </NextBoundary>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Solicitar Plaza" }));
    });

    expect(screen.queryByText("No se pudo solicitar la plaza. Inténtalo de nuevo.")).not.toBeInTheDocument();
    expect(screen.getByText("NEXT_REDIRECT")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
