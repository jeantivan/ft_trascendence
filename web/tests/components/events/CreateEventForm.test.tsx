import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEventForm } from "@/components/events/CreateEventForm";
import { createEventAction } from "@/lib/events/actions";

// Fake Server Action: these tests check what the form sends and shows. What the action
// does with it is checked in tests/unit/events/actions.test.ts
vi.mock("@/lib/events/actions", () => ({
  createEventAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
// An option as getEventsPage gives it: the label already written on the server
const SESSION = { id: "33333333-3333-4333-8333-333333333333", label: "mié 9 dic · Rodaje · Grupo Norte" };

// What a Manager types in the three required fields
function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Rodaje del sábado" } });
  fireEvent.change(screen.getByLabelText("Lugar"), { target: { value: "Parque del Retiro" } });
  fireEvent.change(screen.getByLabelText("Fecha y hora"), { target: { value: "2026-12-13T09:30" } });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("CreateEventForm", () => {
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

    render(<CreateEventForm orgId={ORG_ID} templateSessions={[]} />);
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

    render(<CreateEventForm orgId={ORG_ID} templateSessions={[]} />);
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

    render(<CreateEventForm orgId={ORG_ID} templateSessions={[SESSION]} />);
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

    render(<CreateEventForm orgId={ORG_ID} templateSessions={[]} />);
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

    render(<CreateEventForm orgId={ORG_ID} templateSessions={[]} />);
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
