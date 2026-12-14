import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelEventAction,
  createEventAction,
  createFeedbackAction,
  deleteEventAction,
  requestSpotAction,
  reviewSpotAction,
  updateEventAction,
  withdrawSpotAction,
} from "@/lib/events/actions";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";

// Fake repositories: these tests check what each action passes and what it does
// with the answer. What the repository does is the contract suite's job
const createEvent = vi.hoisted(() => vi.fn());
const updateEvent = vi.hoisted(() => vi.fn());
const cancelEvent = vi.hoisted(() => vi.fn());
const deleteEvent = vi.hoisted(() => vi.fn());
const requestSpot = vi.hoisted(() => vi.fn());
const withdrawSpot = vi.hoisted(() => vi.fn());
const approveSpot = vi.hoisted(() => vi.fn());
const rejectSpot = vi.hoisted(() => vi.fn());
const expelFromEvent = vi.hoisted(() => vi.fn());
const findEventOrg = vi.hoisted(() => vi.fn());
const findOrganization = vi.hoisted(() => vi.fn());
// The Feedback module: the same idea, what it does is checked against Postgres
const createFeedback = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ notFound, redirect }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("@/lib/org/organization-repository", () => ({
  organizationRepository: { findById: findOrganization },
}));
vi.mock("@/lib/events/event-repository", () => ({
  eventRepository: {
    createEvent,
    updateEvent,
    cancelEvent,
    deleteEvent,
    requestSpot,
    withdrawSpot,
    approveSpot,
    rejectSpot,
    expelFromEvent,
    findEventOrg,
  },
}));
vi.mock("@/lib/events/feedback-repository", () => ({
  feedbackRepository: { createFeedback },
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const MANAGER = { id: "manager-from-session", email: "m@b.c", nick: "Uno", roleGlobal: "user" as const };
// The platform's Admin: enters any club as "admin", only in the rows that allow it
const ADMIN = { id: "admin-from-session", email: "a@b.c", nick: "Dos", roleGlobal: "admin" as const };
const ATHLETE = { id: "athlete-from-session", email: "t@b.c", nick: "Tres", roleGlobal: "user" as const };
// The Athlete the Manager picks in the form: a valid id, unlike the session's ids
const ATHLETE_ID = "33333333-3333-4333-8333-333333333333";
// startsAt on the club's wall clock, as the form sends it
const FORM = { title: "Series en pista", location: "Pista", startsAt: "2026-12-20T18:30", sessionId: null };
// What the Feedback form sends: never the Manager nor the club
const FEEDBACK_FORM = { eventId: EVENT_ID, athleteId: ATHLETE_ID, body: "Buen ritmo en las series" };

// The permission helpers end by throwing a Next signal (forbidden(), notFound());
// these errors stand for them
class ForbiddenSignal extends Error {}
class NotFoundSignal extends Error {}
class RedirectSignal extends Error {}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireOrgRole).mockResolvedValue({ user: MANAGER, role: "manager" });
  findOrganization.mockResolvedValue({ timezone: "Europe/Madrid" });
  createEvent.mockResolvedValue({ ok: true, eventId: EVENT_ID });
  findEventOrg.mockResolvedValue({ id: EVENT_ID, orgId: ORG_ID });
  updateEvent.mockResolvedValue({ ok: true });
  cancelEvent.mockResolvedValue({ ok: true, changed: true });
  deleteEvent.mockResolvedValue({ ok: true });
  requestSpot.mockResolvedValue({ ok: true, changed: true });
  withdrawSpot.mockResolvedValue({ ok: true, changed: true });
  approveSpot.mockResolvedValue({ ok: true, changed: true });
  rejectSpot.mockResolvedValue({ ok: true, changed: true });
  expelFromEvent.mockResolvedValue({ ok: true, changed: true });
  createFeedback.mockResolvedValue({ ok: true, feedbackId: "44444444-4444-4444-8444-444444444444" });
  // notFound() is not async: it throws on the spot
  notFound.mockImplementation(() => {
    throw new NotFoundSignal();
  });
  // Nor is redirect(): nothing after it runs, and the action returns nothing
  redirect.mockImplementation(() => {
    throw new RedirectSignal();
  });
});

// Every action: each new one adds its row and gets these tests too
const ACTIONS: [string, () => Promise<unknown>][] = [
  ["createEventAction", () => createEventAction(ORG_ID, FORM)],
  ["updateEventAction", () => updateEventAction({ ...FORM, eventId: EVENT_ID })],
  ["cancelEventAction", () => cancelEventAction({ eventId: EVENT_ID })],
  ["deleteEventAction", () => deleteEventAction({ eventId: EVENT_ID })],
  ["requestSpotAction", () => requestSpotAction({ eventId: EVENT_ID })],
  ["withdrawSpotAction", () => withdrawSpotAction({ eventId: EVENT_ID })],
  ["reviewSpotAction", () => reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" })],
  ["createFeedbackAction", () => createFeedbackAction(FEEDBACK_FORM)],
];

describe.each(ACTIONS)("%s", (_name, run) => {
  it("403: a member without the role is rejected and nothing is written (Flow 8)", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new ForbiddenSignal());

    await expect(run()).rejects.toBeInstanceOf(ForbiddenSignal);
    expect(createEvent).not.toHaveBeenCalled();
    expect(updateEvent).not.toHaveBeenCalled();
    expect(cancelEvent).not.toHaveBeenCalled();
    expect(deleteEvent).not.toHaveBeenCalled();
    expect(requestSpot).not.toHaveBeenCalled();
    expect(withdrawSpot).not.toHaveBeenCalled();
    expect(approveSpot).not.toHaveBeenCalled();
    expect(rejectSpot).not.toHaveBeenCalled();
    expect(expelFromEvent).not.toHaveBeenCalled();
    expect(createFeedback).not.toHaveBeenCalled();
  });
});

describe("createEventAction", () => {
  it("creates the Event at the club's time, as the Manager of the session", async () => {
    const result = await createEventAction(ORG_ID, FORM);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["event.write"]);
    // 18:30 in Madrid in December (UTC+1) is 17:30 UTC
    const startsAt = new Date("2026-12-20T17:30:00Z");
    expect(createEvent).toHaveBeenCalledWith(
      ORG_ID,
      MANAGER.id,
      { title: "Series en pista", location: "Pista", startsAt, sessionId: null },
      expect.any(Date),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(result).toEqual({ success: true, eventId: EVENT_ID });
  });

  // The texts were agreed with the team: a new reason must come with its own
  it.each([
    ["starts-in-the-past", "No está permitido introducir horas ni fechas pasadas"],
    ["invalid-session", "Elige una Template Session de un Group de tu club"],
  ])("turns %s into its message and refreshes nothing", async (reason, error) => {
    createEvent.mockResolvedValue({ ok: false, reason });

    const result = await createEventAction(ORG_ID, FORM);

    expect(result).toEqual({ success: false, error });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // The schema's message, so the form can show it, instead of Next's error page
  it("returns the schema's message for invalid data and writes nothing", async () => {
    const result = await createEventAction(ORG_ID, { ...FORM, title: "   " });

    expect(result).toEqual({ success: false, error: "El título no puede estar vacío" });
    expect(createEvent).not.toHaveBeenCalled();
  });
});

describe("updateEventAction", () => {
  // No orgId parameter: the club comes from the Event, never from the browser
  it("updates the Event as a Manager of the Event's club, at the club's time", async () => {
    const result = await updateEventAction({ ...FORM, eventId: EVENT_ID });

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    // The third argument is the function that reads the role; any is fine here
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["event.write"], expect.anything());
    const startsAt = new Date("2026-12-20T17:30:00Z");
    // Without eventId inside the data: it goes on its own
    expect(updateEvent).toHaveBeenCalledWith(
      ORG_ID,
      EVENT_ID,
      { title: "Series en pista", location: "Pista", startsAt, sessionId: null },
      expect.any(Date),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(result).toEqual({ success: true });
  });

  it("404: an Event that does not exist gives notFound() and writes nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(updateEventAction({ ...FORM, eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(updateEvent).not.toHaveBeenCalled();
  });

  it.each([
    ["cancelled", "Este Event está cancelado"],
    ["started", "Este Event ya ha empezado"],
    ["starts-in-the-past", "No está permitido introducir horas ni fechas pasadas"],
    ["invalid-session", "Elige una Template Session de un Group de tu club"],
  ])("turns %s into its message and refreshes nothing", async (reason, error) => {
    updateEvent.mockResolvedValue({ ok: false, reason });

    const result = await updateEventAction({ ...FORM, eventId: EVENT_ID });

    expect(result).toEqual({ success: false, error });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404 as a missing Event
  it("turns not-found into notFound() and refreshes nothing", async () => {
    updateEvent.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(updateEventAction({ ...FORM, eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // As in create: the schema's message for the form, and nothing written
  it("returns the schema's message for invalid data and writes nothing", async () => {
    const result = await updateEventAction({ ...FORM, eventId: EVENT_ID, title: "   " });

    expect(result).toEqual({ success: false, error: "El título no puede estar vacío" });
    expect(updateEvent).not.toHaveBeenCalled();
  });
});

describe("cancelEventAction", () => {
  // Only the eventId: the club comes from the Event, as in update
  it("cancels the Event as a Manager of the Event's club", async () => {
    const result = await cancelEventAction({ eventId: EVENT_ID });

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["event.write"], expect.anything());
    expect(cancelEvent).toHaveBeenCalledWith(ORG_ID, EVENT_ID, expect.any(Date));
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    // Without changed: the button shows nothing different for a second cancel
    expect(result).toEqual({ success: true });
  });

  it("404: an Event that does not exist gives notFound() and writes nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(cancelEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(cancelEvent).not.toHaveBeenCalled();
  });

  it("turns started into its message and refreshes nothing", async () => {
    cancelEvent.mockResolvedValue({ ok: false, reason: "started" });

    const result = await cancelEventAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: false, error: "Este Event ya ha empezado" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404 as a missing Event
  it("turns not-found into notFound() and refreshes nothing", async () => {
    cancelEvent.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(cancelEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // A double click, or another Manager was first (#238): no error to show
  it("answers ok without a message when the Event was already cancelled", async () => {
    cancelEvent.mockResolvedValue({ ok: true, changed: false });

    const result = await cancelEventAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: true });
  });
});

describe("deleteEventAction", () => {
  // Only the Admin's deletion is audited (#147), so a Manager carries no id. The Event's page no
  // longer exists: the action leaves it for the Events of the club the Event was in (I4)
  it("deletes the Event as a Manager of the Event's club and goes back to that club's Events", async () => {
    await expect(deleteEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(RedirectSignal);

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["event.delete"], expect.anything());
    expect(deleteEvent).toHaveBeenCalledWith(ORG_ID, EVENT_ID, { kind: "manager" }, expect.any(Date));
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).not.toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(redirect).toHaveBeenCalledWith(`/events?orgId=${ORG_ID}`);
  });

  // The role read from the database says who deletes, never the browser
  it("deletes the Event as the Admin, with the Admin's id for the audit", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ADMIN, role: "admin" });

    await expect(deleteEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(RedirectSignal);

    const actor = { kind: "admin", adminId: ADMIN.id };
    expect(deleteEvent).toHaveBeenCalledWith(ORG_ID, EVENT_ID, actor, expect.any(Date));
  });

  it("404: an Event that does not exist gives notFound() and deletes nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(deleteEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(deleteEvent).not.toHaveBeenCalled();
  });

  // Deleted by someone else between findEventOrg and the transaction: the same 404
  it("turns not-found into notFound() and refreshes nothing", async () => {
    deleteEvent.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(deleteEventAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  // A pending report in the Event's chat (#352): the page says why and stays where it is
  it("turns pending-reports into its message, refreshes nothing and does not redirect", async () => {
    deleteEvent.mockResolvedValue({ ok: false, reason: "pending-reports" });

    const result = await deleteEventAction({ eventId: EVENT_ID });

    expect(result).toEqual({
      success: false,
      error: "Este Event tiene denuncias pendientes: no se puede borrar hasta que el Admin las revise",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("requestSpotAction", () => {
  // Runs after the outer beforeEach: the session is an Athlete's in this block
  beforeEach(() => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
  });

  // The Athlete comes from the session, never from the form
  it("asks for a spot as the Athlete of the session, in the Event's club", async () => {
    const result = await requestSpotAction({ eventId: EVENT_ID });

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["spotRequest.request"], expect.anything());
    expect(requestSpot).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE.id, expect.any(Date));
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(result).toEqual({ success: true });
  });

  // A rejection is for good for that Event (CONTEXT.md): asking again changes nothing
  it("turns rejected into its message and refreshes nothing", async () => {
    requestSpot.mockResolvedValue({ ok: false, reason: "rejected" });

    const result = await requestSpotAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: false, error: "Tu solicitud de plaza para este Event fue rechazada" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("404: an Event that does not exist gives notFound() and asks for nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(requestSpotAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(requestSpot).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404
  it("turns not-found into notFound() and refreshes nothing", async () => {
    requestSpot.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(requestSpotAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // A double click: the request was already pending, nothing to tell the Athlete
  it("answers ok without a message when the spot was already asked for", async () => {
    requestSpot.mockResolvedValue({ ok: true, changed: false });

    const result = await requestSpotAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: true });
  });
});

describe("withdrawSpotAction", () => {
  beforeEach(() => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
  });

  // As in requestSpotAction: spotRequest.request covers asking and withdrawing
  it("withdraws the spot of the Athlete of the session, in the Event's club", async () => {
    const result = await withdrawSpotAction({ eventId: EVENT_ID });

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["spotRequest.request"], expect.anything());
    expect(withdrawSpot).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE.id, expect.any(Date));
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(result).toEqual({ success: true });
  });

  // The UI shows no "withdraw" without a request, but a Server Action can be called directly
  it("turns no-request into its message and refreshes nothing", async () => {
    withdrawSpot.mockResolvedValue({ ok: false, reason: "no-request" });

    const result = await withdrawSpotAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: false, error: "Esa solicitud de plaza ya no existe" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("404: an Event that does not exist gives notFound() and withdraws nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(withdrawSpotAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(withdrawSpot).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404
  it("turns not-found into notFound() and refreshes nothing", async () => {
    withdrawSpot.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(withdrawSpotAction({ eventId: EVENT_ID })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // A double click: the request was already withdrawn, nothing to tell the Athlete
  it("answers ok without a message when the spot was already withdrawn", async () => {
    withdrawSpot.mockResolvedValue({ ok: true, changed: false });

    const result = await withdrawSpotAction({ eventId: EVENT_ID });

    expect(result).toEqual({ success: true });
  });
});

// The Manager of the outer beforeEach decides on another user's request
describe("reviewSpotAction", () => {
  it("approves the request of the Athlete picked in the form, in the Event's club", async () => {
    const result = await reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" });

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["spotRequest.review"], expect.anything());
    expect(approveSpot).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE_ID, expect.any(Date));
    expect(revalidatePath).toHaveBeenCalledWith("/events");
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(result).toEqual({ success: true });
  });

  // Each verb, only its own operation: a rejection never approves or expels
  it.each([
    ["approve", approveSpot],
    ["reject", rejectSpot],
    ["expel", expelFromEvent],
  ] as const)("%s calls only its own repository operation", async (action, operation) => {
    await reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action });

    expect(operation).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE_ID, expect.any(Date));
    for (const other of [approveSpot, rejectSpot, expelFromEvent]) {
      if (other !== operation) {
        expect(other).not.toHaveBeenCalled();
      }
    }
  });

  // Only a call made by hand gets here: the Manager's buttons send the ids from the
  // page. Any text will do, so the test does not depend on Zod's wording
  it("returns a message for an invalid athleteId and writes nothing", async () => {
    const result = await reviewSpotAction({ eventId: EVENT_ID, athleteId: "not-an-id", action: "approve" });

    expect(result).toEqual({ success: false, error: expect.any(String) });
    expect(approveSpot).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // Two Managers decide on the same request, or the Athlete withdraws it meanwhile:
  // the repository's conditional update stops the second one (#238)
  it("turns status-changed into its message and refreshes nothing", async () => {
    approveSpot.mockResolvedValue({ ok: false, reason: "status-changed" });

    const result = await reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" });

    expect(result).toEqual({ success: false, error: "Otra persona ha cambiado esta solicitud: recarga la página" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("404: an Event that does not exist gives notFound() and decides nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    const run = reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" });
    await expect(run).rejects.toBeInstanceOf(NotFoundSignal);
    expect(approveSpot).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404
  it("turns not-found into notFound() and refreshes nothing", async () => {
    approveSpot.mockResolvedValue({ ok: false, reason: "not-found" });

    const run = reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" });
    await expect(run).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // A double click: the request was already approved, nothing to tell the Manager
  it("answers ok without a message when nothing changed", async () => {
    approveSpot.mockResolvedValue({ ok: true, changed: false });

    const result = await reviewSpotAction({ eventId: EVENT_ID, athleteId: ATHLETE_ID, action: "approve" });

    expect(result).toEqual({ success: true });
  });
});

describe("createFeedbackAction", () => {
  // The club comes from the Event and the Manager from the session, as in review
  it("creates the Feedback as a Manager of the Event's club", async () => {
    const result = await createFeedbackAction(FEEDBACK_FORM);

    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["feedback.write"], expect.anything());
    expect(createFeedback).toHaveBeenCalledWith(MANAGER.id, FEEDBACK_FORM, expect.any(Date));
    // Only the Event's page shows Feedback: the list in /events does not change
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`);
    expect(revalidatePath).not.toHaveBeenCalledWith("/events");
    expect(result).toEqual({ success: true });
  });

  it("404: an Event that does not exist gives notFound() and writes nothing", async () => {
    findEventOrg.mockResolvedValue(null);

    await expect(createFeedbackAction(FEEDBACK_FORM)).rejects.toBeInstanceOf(NotFoundSignal);
    expect(createFeedback).not.toHaveBeenCalled();
  });

  // The schema's message, so the form can show it, instead of Next's error page
  it("returns the schema's message for invalid data and writes nothing", async () => {
    const result = await createFeedbackAction({ ...FEEDBACK_FORM, body: "   " });

    expect(result).toEqual({ success: false, error: "El Feedback no puede estar vacío" });
    expect(createFeedback).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // The texts agreed in #348 (spec of #327). The three about the Athlete share one
  // text: the Manager does not learn from it that the Athlete withdrew their consent
  it.each([
    ["cancelled", "Este Event está cancelado"],
    ["no-session", "Solo los Events que vienen de una Training Template admiten Feedback"],
    ["not-started", "Podrás dar Feedback cuando empiece este Event"],
    ["not-approved", "Ya no puedes dar Feedback a este Athlete: recarga la página"],
    ["not-member", "Ya no puedes dar Feedback a este Athlete: recarga la página"],
    ["no-consent", "Ya no puedes dar Feedback a este Athlete: recarga la página"],
    // The 409 of #238: the same page open in two tabs
    ["duplicate", "Ya has dado Feedback a este Athlete en este Event: recarga la página"],
  ])("turns %s into its message and refreshes nothing", async (reason, error) => {
    createFeedback.mockResolvedValue({ ok: false, reason });

    const result = await createFeedbackAction(FEEDBACK_FORM);

    expect(result).toEqual({ success: false, error });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // Deleted between findEventOrg and the transaction: the same 404
  it("turns not-found into notFound() and refreshes nothing", async () => {
    createFeedback.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(createFeedbackAction(FEEDBACK_FORM)).rejects.toBeInstanceOf(NotFoundSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
