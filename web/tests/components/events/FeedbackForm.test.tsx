import { act, fireEvent, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackForm } from "@/components/events/FeedbackForm";
import { createFeedbackAction, type CreateFeedbackActionResult } from "@/lib/events/actions";
import { NextBoundary } from "../../support/next-boundary";

// Fake Server Action: these tests check what the form sends and shows. What the action
// does with it is checked in tests/unit/events/actions.test.ts
vi.mock("@/lib/events/actions", () => ({
  createFeedbackAction: vi.fn(),
}));

const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const ATHLETE_ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.resetAllMocks();
});

function renderForm() {
  render(<FeedbackForm eventId={EVENT_ID} athleteId={ATHLETE_ID} athleteNick="lucia" />);
}

// The nick is the visible label; "Feedback para" is there for screen readers only
function textarea() {
  return screen.getByRole("textbox", { name: "Feedback para lucia" });
}

function type(body: string) {
  fireEvent.change(textarea(), { target: { value: body } });
}

async function send() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Enviar Feedback" }));
  });
}

describe("FeedbackForm", () => {
  it("sends what the Manager typed, for that Event and Athlete", async () => {
    vi.mocked(createFeedbackAction).mockResolvedValue({ success: true });
    renderForm();

    type("Buen ritmo en las series");
    await send();

    expect(createFeedbackAction).toHaveBeenCalledTimes(1);
    expect(createFeedbackAction).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      athleteId: ATHLETE_ID,
      body: "Buen ritmo en las series",
    });
  });

  // The browser stops an empty one and the 2001st character; the action checks both again
  it("asks for some text, at most 2000 characters", () => {
    renderForm();

    expect(textarea()).toBeRequired();
    expect(textarea()).toHaveAttribute("maxLength", "2000");
  });

  // #238 rule 1: a second click while the first is on its way finds the button disabled
  it("stays disabled, text and button, until the answer arrives", async () => {
    // The answer waits until the test lets it through, to look at the form meanwhile
    let resolveAction!: (value: CreateFeedbackActionResult) => void;
    vi.mocked(createFeedbackAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderForm();

    type("Buen ritmo en las series");
    await send();

    expect(screen.getByRole("button", { name: "Enviando..." })).toBeDisabled();
    expect(textarea()).toBeDisabled();

    await act(async () => {
      resolveAction({ success: true });
    });

    expect(screen.getByRole("button", { name: "Enviar Feedback" })).toBeEnabled();
    expect(textarea()).toBeEnabled();
  });

  // The action already turns each reason into its text (REASON_MESSAGES); what was typed stays,
  // so the Manager does not lose it
  it("shows the text the action answers with, and keeps what was typed", async () => {
    vi.mocked(createFeedbackAction).mockResolvedValue({
      success: false,
      error: "Ya no puedes dar Feedback a este Athlete: recarga la página",
    });
    renderForm();

    type("Buen ritmo en las series");
    await send();

    expect(screen.getByRole("alert")).toHaveTextContent("Ya no puedes dar Feedback a este Athlete: recarga la página");
    expect(textarea()).toHaveValue("Buen ritmo en las series");
  });

  // Textarea.md: aria-invalid paints the red border, and screen readers say the field has an error.
  // Not toBeInvalid(): an empty required field is already invalid for it, before any answer
  it("marks the field as invalid while an error is shown, and clears it on the next try", async () => {
    vi.mocked(createFeedbackAction)
      .mockResolvedValueOnce({ success: false, error: "Ya no puedes dar Feedback a este Athlete: recarga la página" })
      .mockResolvedValueOnce({ success: true });
    renderForm();

    expect(textarea()).not.toHaveAttribute("aria-invalid", "true");

    type("Buen ritmo en las series");
    await send();

    expect(textarea()).toHaveAttribute("aria-invalid", "true");

    await send();

    expect(textarea()).not.toHaveAttribute("aria-invalid", "true");
  });

  // A network failure or a server error throws instead of answering: the Manager may try again
  it("shows a generic text when the action throws, and lets the Manager try again", async () => {
    vi.mocked(createFeedbackAction)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ success: true });
    renderForm();

    type("Buen ritmo en las series");
    await send();

    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo enviar el Feedback. Inténtalo de nuevo.");
    expect(screen.getByRole("button", { name: "Enviar Feedback" })).toBeEnabled();

    await send();

    // The second try went well: the old error does not stay on screen
    expect(createFeedbackAction).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // requireOrgRole redirects to /auth/signed-out when the session is gone or the Manager is
  // blocked, and Next delivers that redirect by rejecting the action's promise
  it("lets Next's redirect through, without the generic text", async () => {
    // React reports what a boundary catches with console.error: silenced, it is expected here
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(createFeedbackAction).mockImplementation(async () => redirect("/auth/signed-out"));
    render(
      <NextBoundary>
        <FeedbackForm eventId={EVENT_ID} athleteId={ATHLETE_ID} athleteNick="lucia" />
      </NextBoundary>,
    );

    type("Buen ritmo en las series");
    await send();

    expect(screen.queryByText("No se pudo enviar el Feedback. Inténtalo de nuevo.")).not.toBeInTheDocument();
    expect(screen.getByText("NEXT_REDIRECT")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
