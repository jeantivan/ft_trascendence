import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEventFeedback, getEventsPage } from "@/lib/events/queries";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";

// Fake Feedback module: these tests check who gets which read and with which id. What each
// read returns is checked against Postgres
const getFeedbackForManager = vi.hoisted(() => vi.fn());
const getFeedbackForAthlete = vi.hoisted(() => vi.fn());
const findEventOrg = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn());
const getMyClubs = vi.hoisted(() => vi.fn());
const listEvents = vi.hoisted(() => vi.fn());
const getEventForManager = vi.hoisted(() => vi.fn());
const findOrganization = vi.hoisted(() => vi.fn());
const listTemplateSessions = vi.hoisted(() => vi.fn());

// The real "server-only" throws outside a server bundle, as in Vitest: replaced by an empty module
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("@/lib/events/event-repository", () => ({
  eventRepository: { findEventOrg, listEvents, getEventForManager },
  listTemplateSessions,
}));
vi.mock("@/lib/events/feedback-repository", () => ({
  feedbackRepository: { getFeedbackForManager, getFeedbackForAthlete },
}));
// The user's clubs, read from their memberships: the only source of the active club in /events
vi.mock("@/lib/org/queries", () => ({ getMyClubs }));
// The club's page, for its time zone
vi.mock("@/lib/org/organization-repository", () => ({
  organizationRepository: { findById: findOrganization },
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const MANAGER = { id: "manager-from-session", email: "m@b.c", nick: "Uno", roleGlobal: "user" as const };
const ATHLETE = { id: "athlete-from-session", email: "t@b.c", nick: "Tres", roleGlobal: "user" as const };
// The platform's Admin: feedback.read does not let them in as "admin" (matrix #2)
const ADMIN = { id: "admin-from-session", email: "a@b.c", nick: "Dos", roleGlobal: "admin" as const };

// Next's notFound() stops rendering by throwing; this error stands for it
class NotFoundSignal extends Error {}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireOrgRole).mockResolvedValue({ user: MANAGER, role: "manager" });
  findEventOrg.mockResolvedValue({ id: EVENT_ID, orgId: ORG_ID });
  // An answer by default: a read called by mistake fails in an expect, not on undefined
  getFeedbackForManager.mockResolvedValue({ ok: true, athletes: [] });
  // notFound() is not async: it throws on the spot
  notFound.mockImplementation(() => {
    throw new NotFoundSignal();
  });
});

describe("getEventFeedback", () => {
  it("gives the Manager their read, with the session's id", async () => {
    const athletes = [{ athleteId: "athlete-1", athleteNick: "Tres", feedback: null }];
    getFeedbackForManager.mockResolvedValue({ ok: true, athletes });

    const result = await getEventFeedback(EVENT_ID);

    // The club comes from the Event, never from the page
    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["feedback.read"], expect.anything());
    expect(getFeedbackForManager).toHaveBeenCalledWith(MANAGER.id, EVENT_ID, expect.any(Date));
    expect(result).toEqual({ role: "manager", ok: true, athletes });
  });

  it("turns an Event deleted after the permission check into notFound()", async () => {
    getFeedbackForManager.mockResolvedValue({ ok: false, reason: "not-found" });

    await expect(getEventFeedback(EVENT_ID)).rejects.toThrow(NotFoundSignal);
  });

  // The page (#350) shows the reason's text instead of the forms
  it.each(["cancelled", "no-session", "not-started"])("passes %s on to the page", async (reason) => {
    getFeedbackForManager.mockResolvedValue({ ok: false, reason });

    const result = await getEventFeedback(EVENT_ID);

    expect(result).toEqual({ role: "manager", ok: false, reason });
  });

  it("gives the Athlete only the Feedback they received, with the session's id", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
    const feedback = [
      { id: "feedback-1", eventId: EVENT_ID, managerNick: "Uno", body: "Buen ritmo", createdAt: new Date() },
    ];
    getFeedbackForAthlete.mockResolvedValue(feedback);

    const result = await getEventFeedback(EVENT_ID);

    expect(getFeedbackForAthlete).toHaveBeenCalledWith(ATHLETE.id, EVENT_ID);
    // The Manager's read would show them the other Athletes' nicks
    expect(getFeedbackForManager).not.toHaveBeenCalled();
    expect(result).toEqual({ role: "athlete", feedback });
  });

  // That an Admin outside the club gets not-member here is checked in org-role.test.ts;
  // this test checks that the rejection comes before any read
  it("reads nothing when the permission check rejects, like an Admin outside the club", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new NotFoundSignal());

    await expect(getEventFeedback(EVENT_ID)).rejects.toThrow(NotFoundSignal);
    expect(getFeedbackForManager).not.toHaveBeenCalled();
    expect(getFeedbackForAthlete).not.toHaveBeenCalled();
  });

  // The read goes by the role in the club, never by the global role
  it("gives an Admin who is an Athlete of the club only the Feedback they received", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ADMIN, role: "athlete" });
    getFeedbackForAthlete.mockResolvedValue([]);

    const result = await getEventFeedback(EVENT_ID);

    expect(getFeedbackForAthlete).toHaveBeenCalledWith(ADMIN.id, EVENT_ID);
    expect(getFeedbackForManager).not.toHaveBeenCalled();
    expect(result).toEqual({ role: "athlete", feedback: [] });
  });
});

describe("getEventsPage", () => {
  // A club the user does not belong to, as a hand-written ?orgId= would bring
  const OTHER_ORG_ID = "33333333-3333-4333-8333-333333333333";
  // The user's clubs, as getMyClubs returns them: by name
  const CLUB_A = { orgId: ORG_ID, name: "Club A", role: "manager" as const, isLastManager: false };
  const CLUB_B = {
    orgId: "44444444-4444-4444-8444-444444444444",
    name: "Club B",
    role: "athlete" as const,
    isLastManager: false,
  };
  // The page's now: the expected ranges below are written from it by hand
  const NOW = new Date("2026-12-08T10:00:00.000Z");

  beforeEach(() => {
    // Only Date: setTimeout and the Promises keep working
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    listEvents.mockResolvedValue([]);
    listTemplateSessions.mockResolvedValue([]);
    // Every club exists, in Madrid, unless a test says otherwise
    findOrganization.mockImplementation(async (orgId: string) => ({
      id: orgId,
      name: "Club",
      description: null,
      timezone: "Europe/Madrid",
      deleteAt: null,
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // event.read lets an Admin into any club as "admin": checking the ?orgId= with
  // requireOrgRole before the memberships would show them that club's Events
  it("gives no-club to a user without clubs who asks for another club, and checks no club", async () => {
    getMyClubs.mockResolvedValue([]);

    const result = await getEventsPage(OTHER_ORG_ID);

    expect(result).toEqual({ status: "no-club" });
    expect(requireOrgRole).not.toHaveBeenCalled();
  });

  // Made up, or from a club they left: the first club, as in /club
  it("shows the first club when ?orgId= is not one of the user's clubs", async () => {
    getMyClubs.mockResolvedValue([CLUB_A, CLUB_B]);

    const result = await getEventsPage(OTHER_ORG_ID);

    // The role is checked again in the database, for the club that is shown
    expect(requireOrgRole).toHaveBeenCalledWith(CLUB_A.orgId, ORG_ROLES["event.read"]);
    expect(result).toMatchObject({ status: "ok", activeClub: CLUB_A, role: "manager" });
  });

  // ?orgId=B&orgId=X arrives as an array: the first value counts, as in /club and /training
  it("shows the requested club when it is one of the user's, taking the first ?orgId=", async () => {
    getMyClubs.mockResolvedValue([CLUB_A, CLUB_B]);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });

    const result = await getEventsPage([CLUB_B.orgId, OTHER_ORG_ID]);

    expect(requireOrgRole).toHaveBeenCalledWith(CLUB_B.orgId, ORG_ROLES["event.read"]);
    expect(result).toMatchObject({ status: "ok", clubs: [CLUB_A, CLUB_B], activeClub: CLUB_B, role: "athlete" });
  });

  // The cards write the time in the zone of the club shown, not in the first club's
  it("gives the time zone of the club it shows", async () => {
    getMyClubs.mockResolvedValue([CLUB_A, CLUB_B]);
    findOrganization.mockImplementation(async (orgId: string) => ({
      id: orgId,
      name: "Club",
      description: null,
      timezone: orgId === CLUB_B.orgId ? "Atlantic/Canary" : "Europe/Madrid",
      deleteAt: null,
    }));

    const result = await getEventsPage(CLUB_B.orgId);

    expect(result).toMatchObject({ status: "ok", activeClub: CLUB_B, timezone: "Atlantic/Canary" });
  });

  it("reads the next 8 weeks and the previous 4 from one now, for the session's user", async () => {
    getMyClubs.mockResolvedValue([CLUB_A, CLUB_B]);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
    // Each read moves the clock a minute: a second new Date() in the code would give
    // ranges that do not meet at NOW, and an Event between them would be lost or shown twice
    listEvents.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 60_000);
      return [];
    });

    await getEventsPage(CLUB_B.orgId);

    expect(listEvents).toHaveBeenCalledTimes(2);
    // The viewer is the session's user: their own Spot Request, nobody else's
    expect(listEvents).toHaveBeenCalledWith(CLUB_B.orgId, ATHLETE.id, {
      from: new Date("2026-12-08T10:00:00.000Z"),
      to: new Date("2027-02-02T10:00:00.000Z"),
    });
    expect(listEvents).toHaveBeenCalledWith(CLUB_B.orgId, ATHLETE.id, {
      from: new Date("2026-11-10T10:00:00.000Z"),
      to: new Date("2026-12-08T10:00:00.000Z"),
    });
  });

  it("puts each read in its section", async () => {
    getMyClubs.mockResolvedValue([CLUB_A]);
    const upcoming = [{ id: "starts-after-now" }];
    const recent = [{ id: "started-before-now" }];
    // By the range, not by the order of the calls: the order is the code's business
    listEvents.mockImplementation(async (_orgId: string, _viewerId: string, range: { from: Date }) =>
      range.from.getTime() === NOW.getTime() ? upcoming : recent,
    );

    const result = await getEventsPage(undefined);

    expect(result).toMatchObject({ status: "ok", upcoming, recent });
  });

  // The options of the form's selector: only the Manager creates Events (event.write)
  it("gives the Manager the Template Sessions from the club's today, with their labels", async () => {
    getMyClubs.mockResolvedValue([CLUB_A]);
    listTemplateSessions.mockResolvedValue([
      { id: "session-1", scheduledAt: new Date("2026-12-08T23:00:00.000Z"), sessionType: "rodaje", groupName: "Grupo Norte" },
    ]);

    const result = await getEventsPage(undefined);

    // NOW is 8 Dec 11:00 in Madrid (UTC+1): the club's today starts at 7 Dec 23:00 UTC.
    // From NOW itself, this morning's Session would be missing; from UTC midnight, 1 hour late
    expect(listTemplateSessions).toHaveBeenCalledWith(CLUB_A.orgId, new Date("2026-12-07T23:00:00.000Z"));
    expect(result).toMatchObject({
      status: "ok",
      templateSessions: [{ id: "session-1", label: "mié 9 dic · Rodaje · Grupo Norte" }],
    });
  });

  // session.read lets the Athlete see only their own Sessions (#2): the club's Template Sessions
  // would reach their browser with the page's data, even if no form shows them
  it("gives the Athlete no Template Sessions, and does not read them", async () => {
    getMyClubs.mockResolvedValue([CLUB_B]);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });

    const result = await getEventsPage(undefined);

    expect(listTemplateSessions).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "ok", templateSessions: [] });
  });

  // getEventForManager is the only read with nicks: the list shows how many, never who (#2),
  // also to the Manager, who sees who asked in the Event's page (#350)
  it("never reads who asked for a spot, also for a Manager", async () => {
    getMyClubs.mockResolvedValue([CLUB_A]);

    await getEventsPage(undefined);

    expect(listEvents).toHaveBeenCalled();
    expect(getEventForManager).not.toHaveBeenCalled();
  });
});
