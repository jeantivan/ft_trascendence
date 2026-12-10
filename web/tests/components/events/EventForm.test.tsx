import { act, fireEvent, render, screen } from "@testing-library/react";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventForm } from "@/components/events/EventForm";
import { createEventAction, updateEventAction } from "@/lib/events/actions";
import { NextBoundary } from "../../support/next-boundary";

// Fake Server Action: these tests check what the form sends and shows. What the action
// does with it is checked in tests/unit/events/actions.test.ts
vi.mock("@/lib/events/actions", () => ({
  createEventAction: vi.fn(),
  updateEventAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
// An option as getEventsPage gives it: the label already written on the server
const SESSION = { id: "33333333-3333-4333-8333-333333333333", label: "mié 9 dic · Rodaje · Grupo Norte" };

// The edit form's starting values, as getEventPage gives them: the time on the club's clock
const INITIAL = {
  title: "Rodaje del sábado",
  location: "Parque del Retiro",
  startsAt: "2026-12-12T10:00",
  sessionId: SESSION.id,
};

// What a Manager types in the three required fields
function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Rodaje del sábado" } });
  fireEvent.change(screen.getByLabelText("Lugar"), { target: { value: "Parque del Retiro" } });
  fireEvent.change(screen.getByLabelText("Fecha y hora"), { target: { value: "2026-12-13T09:30" } });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("EventForm, create mode", () => {
  // The time goes as typed, on the club's clock: the action converts it with the club's zone.
  // #238 row 16: the disabled button is the only guard against a double click here
  it("sends what the Manager typed, the time as is, and stays disabled until the answer arrives", async () => {
    // The answer waits until the test lets it through, to look at the button meanwhile
    let resolveAction!: (value: { success: true; eventId: string }) => void;
    vi.mocked(createEventAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<EventForm mode="create" orgId={ORG_ID} templateSessions={[]} />);
    fillRequiredFields();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Crear Event" }));
    });

    expect(createEventAction).toHaveBeenCalledWith(ORG_ID, {
      title: "Rodaje del sábado",
      location: "Parque del Retiro",
      startsAt: "2026-12-13T09:30",
      sessionId: null,
    });
    const pendingButton = screen.getByRole("button", { name: "Creando..." });
    expect(pendingButton).toBeDisabled();

    await act(async () => {
      fireEvent.click(pendingButton);
    });

    expect(createEventAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAction({ success: true, eventId: EVENT_ID });
    });

    expect(screen.getByRole("button", { name: "Crear Event" })).toBeEnabled();
  });

  // The new Event shows up in Próximos: that is the confirmation, with no message
  it("empties the form after creating, without a success message", async () => {
    vi.mocked(createEventAction).mockResolvedValue({ success: true, eventId: EVENT_ID });

    render(<EventForm mode="create" orgId={ORG_ID} templateSessions={[]} />);
    fillRequiredFields();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Crear Event" }));
    });

    expect(screen.getByLabelText("Título")).toHaveValue("");
    expect(screen.getByLabelText("Lugar")).toHaveValue("");
    expect(screen.getByLabelText("Fecha y hora")).toHaveValue("");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("sends the chosen Template Session by its id, and goes back to none after creating", async () => {
    vi.mocked(createEventAction).mockResolvedValue({ success: true, eventId: EVENT_ID });

    render(<EventForm mode="create" orgId={ORG_ID} templateSessions={[SESSION]} />);
    fillRequiredFields();
    const selector = screen.getByLabelText("Template Session (opcional)");
    fireEvent.change(selector, { target: { value: SESSION.id } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Crear Event" }));
    });

    expect(createEventAction).toHaveBeenCalledWith(ORG_ID, expect.objectContaining({ sessionId: SESSION.id }));
    expect(selector).toHaveDisplayValue("Sin Template Session");
  });

  // The action already turns each reason into its text. The fields keep what was typed:
  // the Manager fixes the date without typing the rest again
  it("shows the text the action answers with, and keeps what was typed", async () => {
    vi.mocked(createEventAction).mockResolvedValue({
      success: false,
      error: "No está permitido introducir horas ni fechas pasadas",
    });

    render(<EventForm mode="create" orgId={ORG_ID} templateSessions={[]} />);
    fillRequiredFields();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Crear Event" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("No está permitido introducir horas ni fechas pasadas");
    expect(screen.getByLabelText("Título")).toHaveValue("Rodaje del sábado");
    expect(screen.getByLabelText("Fecha y hora")).toHaveValue("2026-12-13T09:30");
  });

  // A network failure or a server error throws instead of answering: the Manager may try again
  it("shows a generic text when the action throws, and lets the Manager try again", async () => {
    vi.mocked(createEventAction)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ success: true, eventId: EVENT_ID });

    render(<EventForm mode="create" orgId={ORG_ID} templateSessions={[]} />);
    fillRequiredFields();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Crear Event" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo crear el Event. Inténtalo de nuevo.");
    const button = screen.getByRole("button", { name: "Crear Event" });
    expect(button).toBeEnabled();

    await act(async () => {
      fireEvent.click(button);
    });

    // The second try went well: the old error does not stay on screen
    expect(createEventAction).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("EventForm, edit mode", () => {
  // I3: an Event linked to a Session before today keeps it when only the title changes. Without
  // it in the options, saving would leave the Event with no Template Session and no Feedback
  it("starts with the Event's values, sends them with its Template Session, and keeps them after saving", async () => {
    vi.mocked(updateEventAction).mockResolvedValue({ success: true });
    const onSaved = vi.fn();

    render(<EventForm mode="edit" eventId={EVENT_ID} initial={INITIAL} onSaved={onSaved} templateSessions={[SESSION]} />);
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Rodaje largo del sábado" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    });

    expect(updateEventAction).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      title: "Rodaje largo del sábado",
      location: "Parque del Retiro",
      startsAt: "2026-12-12T10:00",
      sessionId: SESSION.id,
    });
    expect(createEventAction).not.toHaveBeenCalled();
    // The page closes the Modal; the action already refreshed the Event's page
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Título")).toHaveValue("Rodaje largo del sábado");
  });

  it("shows the text the action answers with, keeps what was typed and stays open", async () => {
    vi.mocked(updateEventAction).mockResolvedValue({ success: false, error: "Este Event ya ha empezado" });
    const onSaved = vi.fn();

    render(<EventForm mode="edit" eventId={EVENT_ID} initial={INITIAL} onSaved={onSaved} templateSessions={[SESSION]} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Este Event ya ha empezado");
    expect(screen.getByLabelText("Título")).toHaveValue("Rodaje del sábado");
    expect(onSaved).not.toHaveBeenCalled();
  });

  // requireOrgRole redirects to /auth/signed-out when the session is gone or the Manager is
  // blocked, and Next delivers that redirect by rejecting the action's promise. The same catch
  // serves the create mode
  it("lets Next's redirect through, without the generic text", async () => {
    // React reports what a boundary catches with console.error: silenced, it is expected here
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(updateEventAction).mockImplementation(async () => redirect("/auth/signed-out"));
    render(
      <NextBoundary>
        <EventForm mode="edit" eventId={EVENT_ID} initial={INITIAL} onSaved={vi.fn()} templateSessions={[SESSION]} />
      </NextBoundary>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    });

    expect(screen.queryByText("No se pudo guardar el Event. Inténtalo de nuevo.")).not.toBeInTheDocument();
    expect(screen.getByText("NEXT_REDIRECT")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
