import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { redirect } from "next/navigation";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { EventActionButton, type EventActionResult } from "@/components/events/EventActionButton";
import { NextBoundary } from "../../support/next-boundary";

beforeAll(() => {
  // jsdom does not implement showModal() or close() on <dialog> (as in Modal.test.tsx)
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const QUESTION = "¿Expulsar a lucia del Event?";

// The texts of one use: expelling an Athlete. The action is a fake one; what each real action does
// is checked in tests/unit/events/actions.test.ts
function renderButton(action: () => Promise<EventActionResult>) {
  render(
    <EventActionButton
      label="Expulsar"
      pendingLabel="Expulsando..."
      question={QUESTION}
      failed="No se pudo expulsar. Inténtalo de nuevo."
      action={action}
    />,
  );
}

async function click(name: string, scope: Pick<typeof screen, "getByRole"> = screen) {
  await act(async () => {
    fireEvent.click(scope.getByRole("button", { name }));
  });
}

// Confirm inside the Modal: the button outside it has the same text
async function confirm() {
  await click("Expulsar");
  await click("Expulsar", within(screen.getByRole("dialog", { name: QUESTION })));
}

describe("EventActionButton", () => {
  // Expelling, rejecting, cancelling and deleting are final (CONTEXT.md): nothing goes out
  // until the Manager says yes
  it("asks before sending, and sends nothing when the Manager goes back", async () => {
    const action = vi.fn<() => Promise<EventActionResult>>();
    renderButton(action);

    await click("Expulsar");

    expect(screen.getByRole("dialog", { name: QUESTION })).toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();

    await click("Volver");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  // Admitting is not final (the Manager can expel afterwards): without a question it goes out at once
  it("sends at once when there is no question", async () => {
    const action = vi.fn<() => Promise<EventActionResult>>().mockResolvedValue({ success: true });
    render(
      <EventActionButton
        label="Admitir"
        pendingLabel="Admitiendo..."
        failed="No se pudo admitir. Inténtalo de nuevo."
        action={action}
      />,
    );

    await click("Admitir");

    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // #238 rule 1: a second click while the first is on its way finds the button disabled
  it("sends once confirmed and stays disabled until the answer arrives", async () => {
    let resolveAction!: (value: EventActionResult) => void;
    const action = vi.fn(
      () =>
        new Promise<EventActionResult>((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderButton(action);

    await confirm();

    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expulsando..." })).toBeDisabled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Expulsar" })).toBeEnabled();
  });

  // The action already turns each reason into its text (REASON_MESSAGES): the button shows it as is
  it("shows the text the action answers with", async () => {
    renderButton(vi.fn().mockResolvedValue({ success: false, error: "Este Event ya ha empezado" }));

    await confirm();

    expect(screen.getByRole("alert")).toHaveTextContent("Este Event ya ha empezado");
  });

  // A network failure or a server error throws instead of answering: the Manager may try again
  it("shows a generic text when the action throws, and lets the Manager try again", async () => {
    const action = vi
      .fn<() => Promise<EventActionResult>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ success: true });
    renderButton(action);

    await confirm();

    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo expulsar. Inténtalo de nuevo.");
    expect(screen.getByRole("button", { name: "Expulsar" })).toBeEnabled();

    await confirm();

    // The second try went well: the old error does not stay on screen
    expect(action).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // An Event with a pending report cannot be deleted (#352): the warning comes out on the first
  // click, without a Modal that would confirm something the server refuses. Then the button goes:
  // pressing it again would only repeat the warning
  it("shows the blocked text at once, without asking or sending, in place of the button", async () => {
    const action = vi.fn<() => Promise<EventActionResult>>();
    render(
      <EventActionButton
        label="Borrar Event"
        pendingLabel="Borrando..."
        question="¿Borrar este Event?"
        blocked="Este Event tiene denuncias pendientes"
        failed="No se pudo borrar el Event. Inténtalo de nuevo."
        action={action}
      />,
    );

    await click("Borrar Event");

    expect(screen.getByRole("alert")).toHaveTextContent("Este Event tiene denuncias pendientes");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Borrar Event" })).not.toBeInTheDocument();
  });

  // deleteEventAction redirects, and Next delivers its redirect by rejecting the action's promise
  // (server-action-reducer.js). The button lets it through to Next, without its alert
  it("lets Next's redirect through, without the generic text", async () => {
    // React reports what a boundary catches with console.error: silenced, it is expected here
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <NextBoundary>
        <EventActionButton
          label="Borrar Event"
          pendingLabel="Borrando..."
          question="¿Borrar este Event?"
          failed="No se pudo borrar el Event. Inténtalo de nuevo."
          action={async () => redirect("/events")}
        />
      </NextBoundary>,
    );

    await click("Borrar Event");
    await click("Borrar Event", within(screen.getByRole("dialog", { name: "¿Borrar este Event?" })));

    expect(screen.queryByText("No se pudo borrar el Event. Inténtalo de nuevo.")).not.toBeInTheDocument();
    expect(screen.getByText("NEXT_REDIRECT")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
