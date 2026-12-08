import "server-only";
import { notFound } from "next/navigation";
import { formatTemplateSessionLabel } from "@/components/events/format";
import { organizationRepository, type UserClub } from "@/lib/org/organization-repository";
import { getMyClubs } from "@/lib/org/queries";
import { findOrgResource } from "@/lib/permissions/find-org-resource";
import type { OrgRole } from "@/lib/permissions/org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgResource } from "@/lib/permissions/require-org-resource";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { firstSearchParam } from "@/lib/search-params";
import { clubDateOf, clubMidnightToUtc } from "@/lib/time/club-time";
import type { AthleteFeedbackView, EventMemberView, ManagerFeedbackView } from "./contracts";
import { eventRepository, listTemplateSessions } from "./event-repository";
import { feedbackRepository } from "./feedback-repository";

// Event reads for Server Components (pages). Not a "use server" file: those exports would become
// public endpoints, and reads need none. "server-only" makes the build fail if a Client Component
// imports this module

// What the Event's page shows in its Feedback section, by the reader's role in the club
export type EventFeedback =
  // The Athletes who can receive Feedback, each with this Manager's Feedback or null
  | { role: "manager"; ok: true; athletes: ManagerFeedbackView[] }
  // The Event does not admit Feedback: the page shows the reason's text instead of the forms
  | { role: "manager"; ok: false; reason: "cancelled" | "no-session" | "not-started" }
  // The Feedback this Athlete received in the Event, from any Manager
  | { role: "athlete"; feedback: AthleteFeedbackView[] };

// For the Event's page (#350). As in the Server Actions, the club comes from the Event and the
// reader from the session
export async function getEventFeedback(eventId: string): Promise<EventFeedback> {
  const event = await findOrgResource(eventId, (id) => eventRepository.findEventOrg(id));
  // Outside try/catch: it redirects, 404s or 403s by throwing
  const { resource, user, role } = await requireOrgResource(event, ORG_ROLES["feedback.read"]);
  if (role === "manager") {
    const result = await feedbackRepository.getFeedbackForManager(user.id, resource.id, new Date());
    if (!result.ok) {
      // The Event was deleted after the permission check: the same 404 as one that never existed
      if (result.reason === "not-found") {
        notFound();
      }
      // notFound() is never: here reason can no longer be "not-found"
      return { role: "manager", ok: false, reason: result.reason };
    }
    return { role: "manager", ok: true, athletes: result.athletes };
  }
  // Any other role reads only the Feedback it received: if feedback.read ever let a new role
  // in, it would get nothing about other people
  const feedback = await feedbackRepository.getFeedbackForAthlete(user.id, resource.id);
  return { role: "athlete", feedback };
}

// The two sections of /events: Próximos, the next 8 weeks; Recientes, the previous 4.
// Days of 24 h: a clock change moves the edge by one hour, which nobody notices here
const DAY_MS = 24 * 60 * 60 * 1000;
const UPCOMING_DAYS = 56;
const RECENT_DAYS = 28;

// An option of the form's Template Session selector: its id and "mié 9 dic · Rodaje · Grupo Norte"
export type TemplateSessionOption = { id: string; label: string };

// What /events shows (#349)
export type EventsPageData =
  | { status: "no-club" }
  // clubs feeds the selector; activeClub is the one shown. upcoming and recent: how many
  // spots are approved, never who (#2)
  | {
      status: "ok";
      clubs: UserClub[];
      activeClub: UserClub;
      // activeClub's IANA zone: the cards write the time on the club's clock
      timezone: string;
      role: OrgRole;
      upcoming: EventMemberView[];
      recent: EventMemberView[];
      // The Template Sessions a new Event can be linked to, from the club's today
      templateSessions: TemplateSessionOption[];
    };

// For /events. orgIdParam is the page's ?orgId=, as it arrives
export async function getEventsPage(orgIdParam?: string | string[]): Promise<EventsPageData> {
  // The clubs come from the memberships, never from ?orgId=: without one, the Admin
  // sees the empty page too
  const clubs = await getMyClubs();
  if (clubs.length === 0) {
    return { status: "no-club" };
  }
  // One of their clubs, or the first: a ?orgId= from another club never reaches requireOrgRole
  const requestedOrgId = firstSearchParam(orgIdParam);
  const activeClub = clubs.find((club) => club.orgId === requestedOrgId) ?? clubs[0];
  // It redirects, 404s or 403s by throwing, as in getEventFeedback: never inside a try/catch.
  // The role again from the database, for this club
  const { user, role } = await requireOrgRole(activeClub.orgId, ORG_ROLES["event.read"]);
  // One now for both: with two, an Event starting between them would be lost or shown twice.
  // The viewer is the session's user, so each one sees only their own Spot Request
  const now = new Date();
  const [organization, upcoming, recent] = await Promise.all([
    organizationRepository.findById(activeClub.orgId),
    eventRepository.listEvents(activeClub.orgId, user.id, {
      from: now,
      to: new Date(now.getTime() + UPCOMING_DAYS * DAY_MS),
    }),
    eventRepository.listEvents(activeClub.orgId, user.id, {
      from: new Date(now.getTime() - RECENT_DAYS * DAY_MS),
      to: now,
    }),
  ]);
  // The club was deleted after the permission check: the same 404 as one that never existed
  if (!organization) {
    notFound();
  }
  const timezone = organization.timezone;
  // Only the Manager creates Events (event.write). Never to the Athlete: session.read lets them
  // see only their own Sessions (#2), and these would reach the browser with the page's data
  let templateSessions: TemplateSessionOption[] = [];
  if (role === "manager") {
    // From the club's midnight, not from now: a Session is a day, and today's is still valid
    const today = clubMidnightToUtc(clubDateOf(now, timezone), timezone);
    const sessions = await listTemplateSessions(activeClub.orgId, today);
    // The labels on the server, with the club's zone, as the cards' times
    templateSessions = sessions.map((session) => ({
      id: session.id,
      label: formatTemplateSessionLabel(session, timezone),
    }));
  }
  return { status: "ok", clubs, activeClub, timezone, role, upcoming, recent, templateSessions };
}
