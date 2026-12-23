import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventPage from "@/app/(app)/events/[id]/page";
import {
  cancelEventAction,
  createFeedbackAction,
  deleteEventAction,
  reviewSpotAction,
  updateEventAction,
} from "@/lib/events/actions";
import type { EventManagerView, EventMemberView } from "@/lib/events/contracts";
import { getEventPage, type EventPageData } from "@/lib/events/queries";
import { REASON_MESSAGES } from "@/lib/events/reason-messages";

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    useRouter: () => ({ refresh: vi.fn() }),
  };
});
// Fake read: what getEventPage decides (role, reads, started) is checked in
// tests/unit/events/queries.test.ts. Here, only what the page shows with its answer
vi.mock("@/lib/events/queries", () => ({
  getEventPage: vi.fn(),
}));
// Fake Server Actions: here, only what the page's buttons send. What each action does is
// checked in tests/unit/events/actions.test.ts
vi.mock("@/lib/events/actions", () => ({
  requestSpotAction: vi.fn(),
  withdrawSpotAction: vi.fn(),
  reviewSpotAction: vi.fn(),
  cancelEventAction: vi.fn(),
  deleteEventAction: vi.fn(),
  updateEventAction: vi.fn(),
  createFeedbackAction: vi.fn(),
}));
vi.mock("@/lib/events/chat-actions", () => ({
  postEventMessageAction: vi.fn(),
  deleteEventMessageAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";

// 08:30 UTC: 09:30 in Madrid, 08:30 in the Canary Islands
const EVENT: EventMemberView = {
  id: "33333333-3333-4333-8333-333333333333",
  orgId: ORG_ID,
  title: "Rodaje del domingo",
  location: "Parque del Retiro",
  startsAt: new Date("2026-12-13T08:30:00.000Z"),
  sessionId: null,
  cancelledAt: null,
  approvedCount: 3,
  mySpotRequest: null,
};

// What getEventPage answers to an Athlete of a club in the Canary Islands. satisfies keeps
// role as "athlete", so other tests can copy it
const ATHLETE_PAGE = {
  role: "athlete",
  event: EVENT,
  feedback: { role: "athlete", feedback: [] },
  started: false,
  timezone: "Atlantic/Canary",
  chat: null,
} satisfies EventPageData;

// The same Event as the Manager reads it: every Spot Request, each with its nick
const MANAGER_EVENT: EventManagerView = {
  id: EVENT.id,
  orgId: ORG_ID,
  title: EVENT.title,
  location: EVENT.location,
  startsAt: EVENT.startsAt,
  sessionId: null,
  cancelledAt: null,
  approvedCount: 1,
  spotRequests: [
    { athleteId: "44444444-4444-4444-8444-444444444441", nick: "lucia", status: "approved", createdAt: new Date("2026-12-01T10:00:00.000Z") },
    { athleteId: "44444444-4444-4444-8444-444444444442", nick: "alvaro", status: "pending", createdAt: new Date("2026-12-02T10:00:00.000Z") },
    { athleteId: "44444444-4444-4444-8444-444444444443", nick: "carmen", status: "rejected", createdAt: new Date("2026-12-03T10:00:00.000Z") },
    { athleteId: "44444444-4444-4444-8444-444444444444", nick: "diego", status: "withdrawn", createdAt: new Date("2026-12-04T10:00:00.000Z") },
  ],
};

const MANAGER_PAGE = {
  role: "manager",
  event: MANAGER_EVENT,
  feedback: { role: "manager", ok: false, reason: "not-started" },
  started: false,
  timezone: "Atlantic/Canary",
  templateSessions: [],
  initial: { title: EVENT.title, location: EVENT.location, startsAt: "2026-12-13T08:30", sessionId: "" },
  pendingReports: false,
  chat: null,
} satisfies EventPageData;

// A Session the Event is linked to, as an option of the edit form
const SESSION = { id: "55555555-5555-4555-8555-555555555555", label: "dom 13 dic · Rodaje · Grupo Norte" };

// Each row of a list as the Manager reads it: the nick (the row's first element), then its buttons
function rowsIn(listName: string): string[][] {
  const list = screen.getByRole("region", { name: listName });
  return within(list)
    .queryAllByRole("listitem")
    .map((item) => [
      item.firstElementChild?.textContent ?? "",
      ...within(item)
        .queryAllByRole("button")
        .map((button) => button.textContent ?? ""),
    ]);
}

// The buttons of the Event's header card, named by its title
function headerButtons(): string[] {
  const header = screen.getByRole("region", { name: EVENT.title });
  return within(header)
    .queryAllByRole("button")
    .map((button) => button.textContent ?? "");
}

// Each item of the Feedback section: the texts of its innermost elements, in the order shown
function feedbackItems(): string[][] {
  const section = screen.getByRole("region", { name: "Feedback" });
  return within(section)
    .queryAllByRole("listitem")
    .map((item) =>
      Array.from(item.querySelectorAll("*"))
        .filter((element) => element.children.length === 0)
        .map((element) => element.textContent ?? ""),
    );
}

// The nicks of a list, in the order shown
function nicksIn(listName: string): string[] {
  return rowsIn(listName).map((row) => row[0]);
}

beforeAll(() => {
  // jsdom does not implement showModal() or close() on <dialog> (as in Modal.test.tsx)
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("/events/[id] page", () => {
  it("shows the Event's header on the club's clock, with a way back to its club's Events", async () => {
    vi.mocked(getEventPage).mockResolvedValue(ATHLETE_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(getEventPage).toHaveBeenCalledWith(EVENT.id);
    expect(screen.getByRole("heading", { level: 1, name: "Rodaje del domingo" })).toBeInTheDocument();
    // The club's clock, not Madrid's nor the server's
    expect(screen.getByText("dom 13 dic · 08:30")).toBeInTheDocument();
    expect(screen.getByText("Parque del Retiro")).toBeInTheDocument();
    // How many, never who (#2)
    expect(screen.getByText("3 apuntados")).toBeInTheDocument();
    expect(screen.queryByText("Cancelado")).not.toBeInTheDocument();
    // Back to the Events of this Event's club, not to the first club of the user
    const breadcrumb = screen.getByRole("navigation", { name: "Ruta de navegación" });
    expect(within(breadcrumb).getByRole("link", { name: "Eventos" })).toHaveAttribute(
      "href",
      `/events?orgId=${ORG_ID}`,
    );
  });

  // Red, as in the card: whoever had a spot must see it, so nobody turns up
  it("marks a cancelled Event", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      event: { ...EVENT, cancelledAt: new Date("2026-12-10T10:00:00.000Z") },
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.getByText("Cancelado")).toBeInTheDocument();
  });

  // The Athlete's own Spot Request, as in the card (SPOT_STATES)
  it("lets the Athlete withdraw a pending Spot Request before the Event starts", async () => {
    vi.mocked(getEventPage).mockResolvedValue({ ...ATHLETE_PAGE, event: { ...EVENT, mySpotRequest: "pending" } });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.getByText("Plaza Solicitada")).toBeInTheDocument();
    // Only their own button: cancelling and deleting are the Manager's
    expect(headerButtons()).toEqual(["Retirar solicitud"]);
  });

  // The labels a Spot Request can show: three before the Event starts, one after
  const SPOT_LABELS = ["Plaza Solicitada", "Plaza Confirmada", "Sin plaza", "Evento realizado"];

  // started comes from getEventPage: the actions would reject the button anyway. As in the
  // card, only an admitted Athlete keeps a label
  it.each([
    { spot: "approved", labels: ["Evento realizado"] },
    { spot: "pending", labels: [] },
    { spot: "rejected", labels: [] },
  ] as const)("once the Event has started, with a $spot Spot Request, shows the Athlete $labels and no buttons", async ({ spot, labels }) => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      event: { ...EVENT, mySpotRequest: spot },
      started: true,
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    const shownLabels = SPOT_LABELS.filter((label) => screen.queryByText(label) !== null);
    expect(shownLabels).toEqual(labels);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // A spot in an Event that will not happen means nothing: only "Cancelado"
  it("shows no spot nor buttons in a cancelled Event", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      event: { ...EVENT, mySpotRequest: "approved", cancelledAt: new Date("2026-12-10T10:00:00.000Z") },
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.queryByText("Plaza Confirmada")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // Only the Athlete asks for a spot (spotRequest.request)
  it("gives the Admin no spot button", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      role: "admin",
      event: EVENT,
      started: false,
      timezone: "Atlantic/Canary",
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // Rejected and withdrawn requests admit no action: they are left out
  it("shows the Manager who has a spot and who is waiting for one", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(nicksIn("Atletas Confirmados")).toEqual(["lucia"]);
    expect(nicksIn("Solicitudes de Plaza")).toEqual(["alvaro"]);
    expect(screen.queryByText("carmen")).not.toBeInTheDocument();
    expect(screen.queryByText("diego")).not.toBeInTheDocument();
  });

  it("tells the Manager when nobody has a spot or is waiting for one", async () => {
    vi.mocked(getEventPage).mockResolvedValue({ ...MANAGER_PAGE, event: { ...MANAGER_EVENT, approvedCount: 0, spotRequests: [] } });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(within(screen.getByRole("region", { name: "Atletas Confirmados" })).getByText("Nadie tiene plaza todavía")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Solicitudes de Plaza" })).getByText("No hay solicitudes pendientes")).toBeInTheDocument();
  });

  // The verbs each list admits (reviewSpotSchema): expel who has a spot, admit or reject who waits
  it("gives the Manager Expulsar for who has a spot, and Admitir and Rechazar for who is waiting", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(rowsIn("Atletas Confirmados")).toEqual([["lucia", "Expulsar"]]);
    expect(rowsIn("Solicitudes de Plaza")).toEqual([["alvaro", "Admitir", "Rechazar"]]);
  });

  // Each button sends its Event, its row's Athlete and its verb. Rejecting and expelling are final:
  // they go out only after the Modal's question
  it.each([
    { label: "Admitir", list: "Solicitudes de Plaza", question: null, athleteId: "44444444-4444-4444-8444-444444444442", verb: "approve" },
    { label: "Rechazar", list: "Solicitudes de Plaza", question: "¿Rechazar la solicitud de alvaro?", athleteId: "44444444-4444-4444-8444-444444444442", verb: "reject" },
    { label: "Expulsar", list: "Atletas Confirmados", question: "¿Expulsar a lucia del Event?", athleteId: "44444444-4444-4444-8444-444444444441", verb: "expel" },
  ])("$label sends the Event, the Athlete and $verb", async ({ label, list, question, athleteId, verb }) => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);
    vi.mocked(reviewSpotAction).mockResolvedValue({ success: true });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    await act(async () => {
      fireEvent.click(within(screen.getByRole("region", { name: list })).getByRole("button", { name: label }));
    });
    if (question !== null) {
      expect(reviewSpotAction).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(within(screen.getByRole("dialog", { name: question })).getByRole("button", { name: label }));
      });
    }

    expect(reviewSpotAction).toHaveBeenCalledWith({ eventId: EVENT.id, athleteId, action: verb });
  });

  // "" is an account without a nick, as in /admin: the row says so, and the Modal asks without a name
  it.each([
    { label: "Rechazar", list: "Solicitudes de Plaza", status: "pending" as const, question: "¿Rechazar esta solicitud?" },
    { label: "Expulsar", list: "Atletas Confirmados", status: "approved" as const, question: "¿Expulsar a este Athlete del Event?" },
  ])("shows Sin nick in $list, and $label asks without a name", async ({ label, list, status, question }) => {
    const athlete = { athleteId: "44444444-4444-4444-8444-444444444445", nick: "", status, createdAt: new Date("2026-12-05T10:00:00.000Z") };
    vi.mocked(getEventPage).mockResolvedValue({ ...MANAGER_PAGE, event: { ...MANAGER_EVENT, spotRequests: [athlete] } });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(nicksIn(list)).toEqual(["Sin nick"]);
    await act(async () => {
      fireEvent.click(within(screen.getByRole("region", { name: list })).getByRole("button", { name: label }));
    });
    expect(screen.getByRole("dialog", { name: question })).toBeInTheDocument();
  });

  // As the Athlete's spot buttons: once started or cancelled, the actions would refuse anyway
  it.each([
    { state: "started", page: { ...MANAGER_PAGE, started: true } },
    { state: "cancelled", page: { ...MANAGER_PAGE, event: { ...MANAGER_EVENT, cancelledAt: new Date("2026-12-10T10:00:00.000Z") } } },
  ])("gives the Manager the lists without buttons in a $state Event", async ({ page }) => {
    vi.mocked(getEventPage).mockResolvedValue(page);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(rowsIn("Atletas Confirmados")).toEqual([["lucia"]]);
    expect(rowsIn("Solicitudes de Plaza")).toEqual([["alvaro"]]);
  });

  it("lets the Manager edit, cancel or delete an Event that has not started", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(headerButtons()).toEqual(["Editar", "Cancelar Event", "Borrar Event"]);
  });

  // The form starts on the Event as getEventPage gives it, Session included: saving without
  // touching it keeps the Session, and with it the Feedback (I3). Once saved, the Modal closes
  it("Editar opens the form with the Event, and closes it once saved", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...MANAGER_PAGE,
      templateSessions: [SESSION],
      initial: { ...MANAGER_PAGE.initial, sessionId: SESSION.id },
    });
    vi.mocked(updateEventAction).mockResolvedValue({ success: true });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Editar Event" })).getByRole("button", { name: "Guardar cambios" }),
      );
    });

    expect(updateEventAction).toHaveBeenCalledWith({
      eventId: EVENT.id,
      title: EVENT.title,
      location: EVENT.location,
      startsAt: "2026-12-13T08:30",
      sessionId: SESSION.id,
    });
    expect(screen.queryByRole("dialog", { name: "Editar Event" })).not.toBeInTheDocument();
  });

  // Each opening starts from the Event: what was typed and not saved does not come back
  it("drops what was typed when the Manager closes Editar without saving", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const dialog = screen.getByRole("dialog", { name: "Editar Event" });
    fireEvent.change(within(dialog).getByLabelText("Título"), { target: { value: "Rodaje del lunes" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));

    expect(
      within(screen.getByRole("dialog", { name: "Editar Event" })).getByLabelText("Título"),
    ).toHaveValue(EVENT.title);
    expect(updateEventAction).not.toHaveBeenCalled();
  });

  // Cancelling needs an Event that has not started and goes ahead; deleteEvent does not look at now
  it.each([
    { state: "started", page: { ...MANAGER_PAGE, started: true } },
    { state: "cancelled", page: { ...MANAGER_PAGE, event: { ...MANAGER_EVENT, cancelledAt: new Date("2026-12-10T10:00:00.000Z") } } },
  ])("lets the Manager only delete a $state Event", async ({ page }) => {
    vi.mocked(getEventPage).mockResolvedValue(page);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(headerButtons()).toEqual(["Borrar Event"]);
  });

  // Both are final: they go out only after the Modal's question, with this Event
  it.each([
    { label: "Cancelar Event", question: "¿Cancelar este Event?", action: cancelEventAction },
    { label: "Borrar Event", question: "¿Borrar este Event?", action: deleteEventAction },
  ])("$label asks first and then sends the Event", async ({ label, question, action }) => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    await act(async () => {
      fireEvent.click(within(screen.getByRole("region", { name: EVENT.title })).getByRole("button", { name: label }));
    });
    expect(action).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: question })).getByRole("button", { name: label }));
    });

    expect(action).toHaveBeenCalledWith({ eventId: EVENT.id });
  });

  // A report of its chat waits for the Admin (#352): deleteEvent would refuse it, so the warning
  // comes out on the first click, without the Modal, and takes the button's place
  it("tells the Manager why an Event with a pending report cannot be deleted, without asking", async () => {
    vi.mocked(getEventPage).mockResolvedValue({ ...MANAGER_PAGE, pendingReports: true });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    const header = screen.getByRole("region", { name: EVENT.title });
    await act(async () => {
      fireEvent.click(within(header).getByRole("button", { name: "Borrar Event" }));
    });

    expect(within(header).getByRole("alert")).toHaveTextContent(REASON_MESSAGES["pending-reports"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(deleteEventAction).not.toHaveBeenCalled();
    // Cancelling is still allowed: pending reports only block the deletion
    expect(headerButtons()).toEqual(["Editar", "Cancelar Event"]);
  });

  // Who is coming is the Manager's to see, never the Athlete's (#2): the Athlete only gets the count
  it("gives the Athlete no lists of who is coming", async () => {
    vi.mocked(getEventPage).mockResolvedValue(ATHLETE_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.queryByRole("region", { name: "Atletas Confirmados" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Solicitudes de Plaza" })).not.toBeInTheDocument();
  });

  // One row per Athlete who can receive Feedback: lucia already has this Manager's, the other
  // one not yet. "" is an account without a nick, as in /admin
  const MANAGER_FEEDBACK_PAGE = {
    ...MANAGER_PAGE,
    feedback: {
      role: "manager",
      ok: true,
      athletes: [
        {
          athleteId: "44444444-4444-4444-8444-444444444441",
          athleteNick: "lucia",
          feedback: {
            id: "66666666-6666-4666-8666-666666666661",
            body: "Buen ritmo en las series",
            createdAt: new Date("2026-12-13T10:00:00.000Z"),
          },
        },
        { athleteId: "44444444-4444-4444-8444-444444444442", athleteNick: "", feedback: null },
      ],
    },
  } satisfies EventPageData;

  // Read-only, with its time on the club's clock
  it("shows the Manager the Feedback an Athlete already has", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_FEEDBACK_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(feedbackItems()[0]).toEqual(["lucia", "dom 13 dic · 10:00", "Buen ritmo en las series"]);
  });

  // Only the row without Feedback has a form, and it sends for that row's Athlete
  it("gives the Manager a form for the Athlete without Feedback, which sends it for that Athlete", async () => {
    vi.mocked(getEventPage).mockResolvedValue(MANAGER_FEEDBACK_PAGE);
    vi.mocked(createFeedbackAction).mockResolvedValue({ success: true });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    const section = within(screen.getByRole("region", { name: "Feedback" }));
    expect(section.getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(section.getByRole("textbox", { name: "Feedback para Sin nick" }), {
      target: { value: "Bien en la tirada" },
    });
    await act(async () => {
      fireEvent.click(section.getByRole("button", { name: "Enviar Feedback" }));
    });

    expect(createFeedbackAction).toHaveBeenCalledWith({
      eventId: EVENT.id,
      athleteId: "44444444-4444-4444-8444-444444444442",
      body: "Bien en la tirada",
    });
  });

  it("tells the Manager when no Athlete can receive Feedback", async () => {
    vi.mocked(getEventPage).mockResolvedValue({ ...MANAGER_PAGE, feedback: { role: "manager", ok: true, athletes: [] } });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(
      within(screen.getByRole("region", { name: "Feedback" })).getByText("Ningún Athlete puede recibir Feedback en este Event"),
    ).toBeInTheDocument();
  });

  // The texts agreed in #348, the same the Feedback action answers with
  it.each([
    { reason: "cancelled", text: "Este Event está cancelado" },
    { reason: "no-session", text: "Solo los Events que vienen de una Training Template admiten Feedback" },
    { reason: "not-started", text: "Podrás dar Feedback cuando empiece este Event" },
  ] as const)("tells the Manager why the Event admits no Feedback: $reason", async ({ reason, text }) => {
    vi.mocked(getEventPage).mockResolvedValue({ ...MANAGER_PAGE, feedback: { role: "manager", ok: false, reason } });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(within(screen.getByRole("region", { name: "Feedback" })).getByText(text)).toBeInTheDocument();
  });

  // In the order getFeedbackForAthlete gives it (oldest first): who wrote it, when and what.
  // null: the Manager deleted their account
  it("shows the Athlete the Feedback they received, with who wrote it", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      feedback: {
        role: "athlete",
        feedback: [
          {
            id: "66666666-6666-4666-8666-666666666661",
            eventId: EVENT.id,
            managerNick: "marta",
            body: "Muy buena salida",
            createdAt: new Date("2026-12-13T10:00:00.000Z"),
          },
          {
            id: "66666666-6666-4666-8666-666666666662",
            eventId: EVENT.id,
            managerNick: null,
            body: "Cuida la cadencia",
            createdAt: new Date("2026-12-13T11:15:00.000Z"),
          },
          {
            id: "66666666-6666-4666-8666-666666666663",
            eventId: EVENT.id,
            managerNick: "",
            body: "Sigue así",
            createdAt: new Date("2026-12-14T09:05:00.000Z"),
          },
        ],
      },
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(feedbackItems()).toEqual([
      ["marta", "dom 13 dic · 10:00", "Muy buena salida"],
      ["Cuenta eliminada", "dom 13 dic · 11:15", "Cuida la cadencia"],
      ["Sin nick", "lun 14 dic · 09:05", "Sigue así"],
    ]);
  });

  // No "sin Feedback" in a run that never had any
  it("gives the Athlete no Feedback section when they received none", async () => {
    vi.mocked(getEventPage).mockResolvedValue(ATHLETE_PAGE);

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.queryByRole("region", { name: "Feedback" })).not.toBeInTheDocument();
  });

  // Health data, never the Admin's (#2): getEventPage does not even read it
  it("gives the Admin no Feedback section and no EventChat section", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      role: "admin",
      event: EVENT,
      started: false,
      timezone: "Atlantic/Canary",
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(screen.queryByRole("region", { name: "Feedback" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Chat del Event" })).not.toBeInTheDocument();
  });

  // Admitted Athlete receives chat from getEventPage and sees the live chat section (#338)
  it("mounts EventChat with its initial messages for an admitted Athlete", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      ...ATHLETE_PAGE,
      chat: {
        access: "write",
        messages: [
          {
            id: "10",
            authorId: "user-1",
            authorNick: "lucia",
            authorImage: "/api/files/lucia-avatar",
            body: "Nos vemos en la pista",
            createdAt: "2026-12-13T09:00:00.000Z",
            createdAtLabel: "dom 13 dic · 09:00",
            deleted: false,
          },
        ],
        viewerId: "viewer-1",
      },
    });

    render(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    const chatSection = screen.getByRole("region", { name: "Chat del Event" });
    expect(within(chatSection).getByText("lucia")).toBeInTheDocument();
    expect(within(chatSection).getByText("Nos vemos en la pista")).toBeInTheDocument();
  });
});
