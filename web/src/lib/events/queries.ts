import "server-only";
import { notFound } from "next/navigation";
import { findOrgResource } from "@/lib/permissions/find-org-resource";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgResource } from "@/lib/permissions/require-org-resource";
import type { AthleteFeedbackView, ManagerFeedbackView } from "./contracts";
import { eventRepository } from "./event-repository";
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
