import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEventFeedback } from "@/lib/events/queries";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";

// Fake Feedback module: these tests check who gets which read and with which id. What each
// read returns is checked against Postgres
const getFeedbackForManager = vi.hoisted(() => vi.fn());
const getFeedbackForAthlete = vi.hoisted(() => vi.fn());
const findEventOrg = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn());

// The real "server-only" throws outside a server bundle, as in Vitest: replaced by an empty module
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("@/lib/events/event-repository", () => ({ eventRepository: { findEventOrg } }));
vi.mock("@/lib/events/feedback-repository", () => ({
  feedbackRepository: { getFeedbackForManager, getFeedbackForAthlete },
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
