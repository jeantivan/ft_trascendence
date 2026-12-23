import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEventFeedback, getEventPage, getEventsPage } from "@/lib/events/queries";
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
const getEventForMember = vi.hoisted(() => vi.fn());
const findOrganization = vi.hoisted(() => vi.fn());
const listTemplateSessions = vi.hoisted(() => vi.fn());
const hasPendingReports = vi.hoisted(() => vi.fn());
const listMessages = vi.hoisted(() => vi.fn());

// The real "server-only" throws outside a server bundle, as in Vitest: replaced by an empty module
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("@/lib/events/event-repository", () => ({
  eventRepository: { findEventOrg, listEvents, getEventForManager, getEventForMember },
  listTemplateSessions,
}));
vi.mock("@/lib/events/feedback-repository", () => ({
  feedbackRepository: { getFeedbackForManager, getFeedbackForAthlete },
}));
vi.mock("@/lib/events/chat-repository", () => ({
  eventChatRepository: { listMessages },
}));
// The user's clubs, read from their memberships: the only source of the active club in /events
vi.mock("@/lib/org/queries", () => ({ getMyClubs }));
// The club's page, for its time zone
vi.mock("@/lib/org/organization-repository", () => ({
  organizationRepository: { findById: findOrganization },
}));
// Whether the Event's chat has a pending report: its answer is checked against Postgres in
// has-pending-reports.db.test.ts. The client is only passed through
vi.mock("@/lib/social/has-pending-reports", () => ({ hasPendingReports }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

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
    listMessages.mockResolvedValue({ ok: false, reason: "forbidden" });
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

describe("getEventPage", () => {
  // What getEventForMember returns: the shared fields and the reader's own Spot Request
  const MEMBER_VIEW = {
    id: EVENT_ID,
    orgId: ORG_ID,
    title: "Series en pista",
    location: "Pista municipal",
    startsAt: new Date("2026-12-12T09:00:00.000Z"),
    sessionId: null,
    cancelledAt: null,
    approvedCount: 1,
    mySpotRequest: null,
  };

  // What getEventForManager returns: the shared fields and who asked, with their nick
  const MANAGER_VIEW = {
    id: EVENT_ID,
    orgId: ORG_ID,
    title: "Series en pista",
    location: "Pista municipal",
    startsAt: new Date("2026-12-12T09:00:00.000Z"),
    sessionId: null,
    cancelledAt: null,
    approvedCount: 1,
    spotRequests: [
      { athleteId: "athlete-1", nick: "Tres", status: "pending", createdAt: new Date("2026-12-01T10:00:00.000Z") },
    ],
  };

  // The page's now, fixed so started can be checked at its edge
  const NOW = new Date("2026-12-09T10:00:00.000Z");
  const ONE_MS_LATER = new Date(NOW.getTime() + 1);

  beforeEach(() => {
    // Only Date: setTimeout and the Promises keep working
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    listMessages.mockResolvedValue({ ok: false, reason: "forbidden" });
    getEventForMember.mockResolvedValue(MEMBER_VIEW);
    getEventForManager.mockResolvedValue(MANAGER_VIEW);
    listTemplateSessions.mockResolvedValue([]);
    hasPendingReports.mockResolvedValue(false);
    // The Event's club exists, in Madrid, unless a test says otherwise
    findOrganization.mockResolvedValue({
      id: ORG_ID,
      name: "Club",
      description: null,
      timezone: "Europe/Madrid",
      deleteAt: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // event.readAttendees is only the Manager's
  it("gives the Manager the read with who asked for a spot", async () => {
    const result = await getEventPage(EVENT_ID);

    expect(getEventForManager).toHaveBeenCalledWith(ORG_ID, EVENT_ID);
    expect(getEventForMember).not.toHaveBeenCalled();
    expect(result).toMatchObject({ role: "manager", event: MANAGER_VIEW });
  });

  // getEventForManager is the only read with nicks: the Athlete sees how many, never who (#2)
  it("gives the Athlete the member read with the session's id, never the Manager's", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });

    const result = await getEventPage(EVENT_ID);

    // The club comes from the Event, never from the page
    expect(findEventOrg).toHaveBeenCalledWith(EVENT_ID);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["event.read"], expect.anything());
    expect(getEventForMember).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE.id);
    expect(getEventForManager).not.toHaveBeenCalled();
    expect(result).toMatchObject({ role: "athlete", event: MEMBER_VIEW });
  });

  it("gives the Manager the Event's Feedback section", async () => {
    const athletes = [{ athleteId: "athlete-1", athleteNick: "Tres", feedback: null }];
    getFeedbackForManager.mockResolvedValue({ ok: true, athletes });

    const result = await getEventPage(EVENT_ID);

    expect(result).toMatchObject({ feedback: { role: "manager", ok: true, athletes } });
  });

  it("gives the Athlete the Feedback they received", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
    const feedback = [
      { id: "feedback-1", eventId: EVENT_ID, managerNick: "Uno", body: "Buen ritmo", createdAt: new Date() },
    ];
    getFeedbackForAthlete.mockResolvedValue(feedback);

    const result = await getEventPage(EVENT_ID);

    expect(result).toMatchObject({ feedback: { role: "athlete", feedback } });
  });

  // feedback.read leaves the Admin out: for an Admin outside the club, getOrgRole answers
  // not-member and the 404 would take the whole page down
  it("gives an Admin outside the club the page without Feedback", async () => {
    // As getOrgRole: "admin" only in the rows that include it; elsewhere, not a member
    vi.mocked(requireOrgRole).mockImplementation(async (_orgId, roles) => {
      if (roles.includes("admin")) {
        return { user: ADMIN, role: "admin" };
      }
      throw new NotFoundSignal();
    });

    const result = await getEventPage(EVENT_ID);

    expect(result).toMatchObject({ role: "admin", event: MEMBER_VIEW });
    expect(result).not.toHaveProperty("feedback");
    expect(getFeedbackForManager).not.toHaveBeenCalled();
    expect(getFeedbackForAthlete).not.toHaveBeenCalled();
  });

  // The actions treat an Event as started from startsAt equal to now (startsAt <= now): the
  // page hides the buttons the actions would reject. Each role returns from its own branch
  it.each([
    { role: "manager", user: MANAGER, when: "at now", startsAt: NOW, started: true },
    { role: "manager", user: MANAGER, when: "1 ms after now", startsAt: ONE_MS_LATER, started: false },
    { role: "athlete", user: ATHLETE, when: "at now", startsAt: NOW, started: true },
    { role: "athlete", user: ATHLETE, when: "1 ms after now", startsAt: ONE_MS_LATER, started: false },
    { role: "admin", user: ADMIN, when: "at now", startsAt: NOW, started: true },
    { role: "admin", user: ADMIN, when: "1 ms after now", startsAt: ONE_MS_LATER, started: false },
  ] as const)("gives the $role started: $started for an Event starting $when", async (row) => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: row.user, role: row.role });
    getEventForMember.mockResolvedValue({ ...MEMBER_VIEW, startsAt: row.startsAt });
    getEventForManager.mockResolvedValue({ ...MANAGER_VIEW, startsAt: row.startsAt });

    const result = await getEventPage(EVENT_ID);

    expect(result).toMatchObject({ started: row.started });
  });

  // A zone other than the default one: the page writes the time on the club's clock
  it("gives the time zone of the Event's club", async () => {
    findOrganization.mockResolvedValue({
      id: ORG_ID,
      name: "Club",
      description: null,
      timezone: "America/Bogota",
      deleteAt: null,
    });

    const result = await getEventPage(EVENT_ID);

    expect(findOrganization).toHaveBeenCalledWith(ORG_ID);
    expect(result).toMatchObject({ timezone: "America/Bogota" });
  });

  it("turns a club deleted after the permission check into notFound()", async () => {
    findOrganization.mockResolvedValue(null);

    await expect(getEventPage(EVENT_ID)).rejects.toThrow(NotFoundSignal);
  });

  // Each role reads the Event from its own branch
  it.each([
    { role: "manager", user: MANAGER },
    { role: "athlete", user: ATHLETE },
  ] as const)("turns an Event deleted after the permission check into notFound() for the $role", async (row) => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: row.user, role: row.role });
    getEventForManager.mockResolvedValue(null);
    getEventForMember.mockResolvedValue(null);

    await expect(getEventPage(EVENT_ID)).rejects.toThrow(NotFoundSignal);
  });

  it("reads nothing when the permission check rejects", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new NotFoundSignal());

    await expect(getEventPage(EVENT_ID)).rejects.toThrow(NotFoundSignal);
    expect(getEventForManager).not.toHaveBeenCalled();
    expect(getEventForMember).not.toHaveBeenCalled();
    expect(findOrganization).not.toHaveBeenCalled();
    expect(getFeedbackForManager).not.toHaveBeenCalled();
    expect(getFeedbackForAthlete).not.toHaveBeenCalled();
  });

  // The edit form (#350). NOW is 9 Dec 11:00 in Madrid (UTC+1): the club's today starts at
  // 8 Dec 23:00 UTC
  it("gives the Manager the Template Sessions plus the Event's own, and the form's initial values", async () => {
    getEventForManager.mockResolvedValue({ ...MANAGER_VIEW, sessionId: "session-1" });
    // Before the club's today: it comes only because it is the Event's own
    listTemplateSessions.mockResolvedValue([
      { id: "session-1", scheduledAt: new Date("2026-12-01T23:00:00.000Z"), sessionType: "rodaje", groupName: "Grupo Norte" },
    ]);

    const result = await getEventPage(EVENT_ID);

    expect(listTemplateSessions).toHaveBeenCalledWith(ORG_ID, new Date("2026-12-08T23:00:00.000Z"), "session-1");
    expect(result).toMatchObject({
      templateSessions: [{ id: "session-1", label: "mié 2 dic · Rodaje · Grupo Norte" }],
      // startsAt is 12 Dec 09:00 UTC: 10:00 on the club's clock
      initial: {
        title: "Series en pista",
        location: "Pista municipal",
        startsAt: "2026-12-12T10:00",
        sessionId: "session-1",
      },
    });
  });

  it("gives the Manager of an Event without Session no includeId and an empty sessionId", async () => {
    const result = await getEventPage(EVENT_ID);

    expect(listTemplateSessions).toHaveBeenCalledWith(ORG_ID, new Date("2026-12-08T23:00:00.000Z"), undefined);
    // "" is the selector's "Sin Template Session": a <select> holds only strings
    expect(result).toMatchObject({ templateSessions: [], initial: { sessionId: "" } });
  });

  // session.read lets the Athlete see only their own Sessions (#2): the club's Template Sessions
  // would reach their browser with the page's data, even if no form shows them
  it.each([
    { role: "athlete", user: ATHLETE },
    { role: "admin", user: ADMIN },
  ] as const)("gives the $role no Template Sessions nor form values, and does not read them", async (row) => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: row.user, role: row.role });

    const result = await getEventPage(EVENT_ID);

    expect(listTemplateSessions).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("templateSessions");
    expect(result).not.toHaveProperty("initial");
  });

  // The page shows the warning when "Borrar Event" is pressed, without the modal (#352)
  it.each([true, false])("gives the Manager pendingReports: %s, from the Event's chat", async (pending) => {
    hasPendingReports.mockResolvedValue(pending);

    const result = await getEventPage(EVENT_ID);

    expect(hasPendingReports).toHaveBeenCalledWith(expect.anything(), EVENT_ID);
    expect(result).toMatchObject({ role: "manager", pendingReports: pending });
  });

  // Only the Manager has the button: a report in the chat is the Admin's to review, not
  // something every member's page carries
  it.each([
    { role: "athlete", user: ATHLETE },
    { role: "admin", user: ADMIN },
  ] as const)("does not ask about pending reports for the $role", async (row) => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: row.user, role: row.role });

    const result = await getEventPage(EVENT_ID);

    expect(hasPendingReports).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("pendingReports");
  });

  it("serializes initial EventChat messages on the club clock when listMessages succeeds", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
    listMessages.mockResolvedValue({
      ok: true,
      access: "write",
      messages: [
        {
          id: BigInt(42),
          authorId: "user-1",
          authorNick: "Uno",
          authorImage: "/api/files/uno-avatar",
          body: "Calentamos en la entrada",
          createdAt: new Date("2026-12-12T09:00:00.000Z"),
          deleted: false,
        },
      ],
    });

    const result = await getEventPage(EVENT_ID);

    expect(listMessages).toHaveBeenCalledWith(ORG_ID, EVENT_ID, ATHLETE.id, null);
    expect(result).toMatchObject({
      role: "athlete",
      chat: {
        access: "write",
        messages: [
          {
            id: "42",
            authorId: "user-1",
            authorNick: "Uno",
            authorImage: "/api/files/uno-avatar",
            body: "Calentamos en la entrada",
            createdAt: "2026-12-12T09:00:00.000Z",
            createdAtLabel: "sáb 12 dic · 10:00",
            deleted: false,
          },
        ],
      },
    });
  });

  // EventChat compares it with each message's authorId, which Postgres keeps in lower case (#442)
  it("gives the chat the session's id in lower case as viewerId", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({
      user: { ...ATHLETE, id: "8F14E45F-CEEA-467A-9575-1C3A7B2B9D10" },
      role: "athlete",
    });
    listMessages.mockResolvedValue({ ok: true, access: "write", messages: [] });

    const result = await getEventPage(EVENT_ID);

    expect(result).toMatchObject({ chat: { viewerId: "8f14e45f-ceea-467a-9575-1c3a7b2b9d10" } });
  });

  it("does not read or expose EventChat for the Admin", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ADMIN, role: "admin" });

    const result = await getEventPage(EVENT_ID);

    expect(listMessages).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("chat");
  });
});
