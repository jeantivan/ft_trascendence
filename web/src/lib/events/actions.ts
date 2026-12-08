"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { organizationRepository } from "@/lib/org/organization-repository";
import { findOrgResource } from "@/lib/permissions/find-org-resource";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgResource } from "@/lib/permissions/require-org-resource";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { clubDateTimeToUtc } from "@/lib/time/club-time";
import { eventRepository, type DeleteEventActor, type ReviewSpotResult } from "./event-repository";
import { feedbackRepository } from "./feedback-repository";
import {
  createEventSchema,
  createFeedbackSchema,
  reviewSpotSchema,
  updateEventSchema,
  type CancelEventInput,
  type CreateEventInput,
  type CreateFeedbackInput,
  type RequestSpotInput,
  type ReviewSpotInput,
  type UpdateEventInput,
  type WithdrawSpotInput,
} from "./schemas";

// The reasons that reach the form as a text: the Event and Spot Request ones agreed
// with the team (#347), the Feedback ones in #348. Record needs every key: a reason
// without its text does not compile
type MessageReason =
  | "starts-in-the-past"
  | "invalid-session"
  | "cancelled"
  | "started"
  | "rejected"
  | "no-request"
  | "status-changed"
  | "no-session"
  | "not-started"
  | "not-approved"
  | "not-member"
  | "no-consent"
  | "duplicate";

// The three reasons about the Athlete share one text: the Manager does not learn from
// it that the Athlete withdrew their health consent
const CANNOT_RECEIVE_FEEDBACK = "Ya no puedes dar Feedback a este Athlete: recarga la página";

const REASON_MESSAGES: Record<MessageReason, string> = {
  "starts-in-the-past": "No está permitido introducir horas ni fechas pasadas",
  "invalid-session": "Elige una Template Session de un Group de tu club",
  "cancelled": "Este Event está cancelado",
  "started": "Este Event ya ha empezado",
  "rejected": "Tu solicitud de plaza para este Event fue rechazada",
  "no-request": "Esa solicitud de plaza ya no existe",
  "status-changed": "Otra persona ha cambiado esta solicitud: recarga la página",
  "no-session": "Solo los Events que vienen de una Training Template admiten Feedback",
  "not-started": "Podrás dar Feedback cuando empiece este Event",
  "not-approved": CANNOT_RECEIVE_FEEDBACK,
  "not-member": CANNOT_RECEIVE_FEEDBACK,
  "no-consent": CANNOT_RECEIVE_FEEDBACK,
  // The 409 of #238: the unique index stopped a second Feedback from this Manager
  "duplicate": "Ya has dado Feedback a este Athlete en este Event: recarga la página",
};

// not-found has no text: the same 404 as an id that does not exist. Not exported:
// a "use server" file may only export async functions
function reasonMessage(reason: MessageReason | "not-found"): string {
  if (reason === "not-found") {
    notFound();
  }
  // notFound() is never: here reason can no longer be "not-found"
  return REASON_MESSAGES[reason];
}

// What the form receives: a failure already as the text to show
export type CreateEventActionResult = { success: true; eventId: string } | { success: false; error: string };

// Creating is the only action whose orgId comes from the browser: there is no
// Event yet to take the club from. requireOrgRole checks it against the database
export async function createEventAction(
  orgId: string,
  input: CreateEventInput,
): Promise<CreateEventActionResult> {
  // The role first: someone outside the club never sees the validation messages
  const { user } = await requireOrgRole(orgId, ORG_ROLES["event.write"]);
  // The type does not protect the server: anyone can call a Server Action with anything
  const parsed = createEventSchema.safeParse(input);
  if (!parsed.success) {
    // The first problem, with the schema's text, as in auth/register.ts
    return { success: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos introducidos" };
  }
  const data = parsed.data;
  const organization = await organizationRepository.findById(orgId);
  if (!organization) {
    notFound();
  }
  const result = await eventRepository.createEvent(
    orgId,
    user.id,
    { ...data, startsAt: clubDateTimeToUtc(data.startsAt, organization.timezone) },
    new Date(),
  );
  // Nothing changed: nothing to refresh
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  return { success: true, eventId: result.eventId };
}

// What the edit form receives, as in create
export type UpdateEventActionResult = { success: true } | { success: false; error: string };

// The club comes from the Event, never from the browser. A malformed or missing
// eventId ends in the same 404 as an Event from another club
export async function updateEventAction(input: UpdateEventInput): Promise<UpdateEventActionResult> {
  // An arrow function, not the bare method: findEventOrg uses this.db, and a method
  // passed on its own loses its object. The fake in the tests does not use this
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource } = await requireOrgResource(event, ORG_ROLES["event.write"]);
  const parsed = updateEventSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos introducidos" };
  }
  // eventId goes on its own; data keeps only the Event's fields. idSchema lower-cases
  // it, so it is the same as resource.id, which the other actions use
  const { eventId, ...data } = parsed.data;
  const organization = await organizationRepository.findById(resource.orgId);
  if (!organization) {
    notFound();
  }
  const result = await eventRepository.updateEvent(
    resource.orgId,
    eventId,
    { ...data, startsAt: clubDateTimeToUtc(data.startsAt, organization.timezone) },
    new Date(),
  );
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${eventId}`);
  return { success: true };
}

// Without changed: a second cancel (a double click) shows nothing different
export type CancelEventActionResult = { success: true } | { success: false; error: string };

// As in update: the club comes from the Event. No cancelEventSchema: its only
// field is eventId, and findOrgResource already checks it with the same z.guid()
export async function cancelEventAction(input: CancelEventInput): Promise<CancelEventActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource } = await requireOrgResource(event, ORG_ROLES["event.write"]);
  // resource.id, as Postgres returns it: always lowercase
  const result = await eventRepository.cancelEvent(resource.orgId, resource.id, new Date());
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}

// The same shape as the others, though no reason has a text yet: the button
// handles every action alike, and pending reports (ticket 06) will bring one
export type DeleteEventActionResult = { success: true } | { success: false; error: string };

// As in cancel: the club comes from the Event, and no schema (findOrgResource
// already checks eventId). event.delete lets the Admin in too
export async function deleteEventAction(input: { eventId: string }): Promise<DeleteEventActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource, user, role } = await requireOrgResource(event, ORG_ROLES["event.delete"]);
  // Only the Admin's deletion is audited (#147), so only the Admin carries an id
  const actor: DeleteEventActor = role === "admin" ? { kind: "admin", adminId: user.id } : { kind: "manager" };
  const result = await eventRepository.deleteEvent(resource.orgId, resource.id, actor, new Date());
  // reasonMessage and not notFound() alone: a new reason (pending reports, ticket 06)
  // without its text will not compile here
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}

// As in cancel: a repeated request (a double click) shows nothing different
export type RequestSpotActionResult = { success: true } | { success: false; error: string };

// No requestSpotSchema, as in cancel: findOrgResource already checks eventId
export async function requestSpotAction(input: RequestSpotInput): Promise<RequestSpotActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource, user } = await requireOrgResource(event, ORG_ROLES["spotRequest.request"]);
  // The Athlete is the session's user: the input has no athleteId to fake
  const result = await eventRepository.requestSpot(resource.orgId, resource.id, user.id, new Date());
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}

// As in request: withdrawing twice (a double click) shows nothing different
export type WithdrawSpotActionResult = { success: true } | { success: false; error: string };

// As in request: the same spotRequest.request key, the Athlete from the session
// and no withdrawSpotSchema
export async function withdrawSpotAction(input: WithdrawSpotInput): Promise<WithdrawSpotActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource, user } = await requireOrgResource(event, ORG_ROLES["spotRequest.request"]);
  const result = await eventRepository.withdrawSpot(resource.orgId, resource.id, user.id, new Date());
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}

// The same shape as the others: the Manager's buttons handle every action alike
export type ReviewSpotActionResult = { success: true } | { success: false; error: string };

// One action for the three verbs, as reviewSpotSchema has one action field.
// The Athlete comes from the form here: the Manager decides on another user
export async function reviewSpotAction(input: ReviewSpotInput): Promise<ReviewSpotActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource } = await requireOrgResource(event, ORG_ROLES["spotRequest.review"]);
  // A schema here, unlike in cancel or request: athleteId comes from the form.
  // idSchema checks it and lower-cases it
  const parsed = reviewSpotSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos introducidos" };
  }
  const { athleteId, action } = parsed.data;
  const now = new Date();
  // No value yet: tsc fails if a case could leave it unassigned
  let result: ReviewSpotResult;
  // A switch and not an object of methods: a method taken out of eventRepository
  // loses its this, as in findOrgResource above
  switch (action) {
    case "approve":
      result = await eventRepository.approveSpot(resource.orgId, resource.id, athleteId, now);
      break;
    case "reject":
      result = await eventRepository.rejectSpot(resource.orgId, resource.id, athleteId, now);
      break;
    case "expel":
      result = await eventRepository.expelFromEvent(resource.orgId, resource.id, athleteId, now);
      break;
  }
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  revalidatePath("/events");
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}

// The same shape as the others. Without feedbackId: once refreshed, the page shows the Feedback
export type CreateFeedbackActionResult = { success: true } | { success: false; error: string };

// As in review: the club comes from the Event and the Manager from the session; the
// Athlete comes from the form. feedback.write lets only the Manager in
export async function createFeedbackAction(input: CreateFeedbackInput): Promise<CreateFeedbackActionResult> {
  const event = await findOrgResource(input.eventId, (id) => eventRepository.findEventOrg(id));
  const { resource, user } = await requireOrgResource(event, ORG_ROLES["feedback.write"]);
  // After the role, as in review: someone outside the club never sees the validation
  // messages. idSchema lower-cases athleteId and the body comes trimmed
  const parsed = createFeedbackSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos introducidos" };
  }
  const result = await feedbackRepository.createFeedback(user.id, parsed.data, new Date());
  // Nothing was saved: nothing to refresh
  if (!result.ok) {
    return { success: false, error: reasonMessage(result.reason) };
  }
  // Only the Event's page shows Feedback: the list in /events does not change
  revalidatePath(`/events/${resource.id}`);
  return { success: true };
}
