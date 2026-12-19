import { z } from "zod";
// enums.ts, not client.ts: only the values, no database client, so forms can import it too
import { SpotRequestStatus } from "@/generated/prisma/enums";
// Every id here: z.guid() that comes out in lower case. Postgres compares uuids
// case-insensitively, JavaScript strings do not, so the in-memory EventRepository
// would not find an id sent in upper case. The same rule as the club's ids
import { idSchema } from "@/lib/org/schemas";

// The id of the linked Session, or null for an Event without one
const sessionIdSchema = idSchema.nullable();

export const createEventSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "El título no puede estar vacío")
    .max(100, "El título no puede superar los 100 caracteres"),
  location: z
    .string()
    .trim()
    .min(1, "El lugar no puede estar vacío")
    .max(200, "El lugar no puede superar los 200 caracteres"),
  // The club's wall clock, without a zone: the server converts it with organization.timezone.
  // The regex because local: true still accepts a final "Z"
  startsAt: z.iso
    .datetime({ local: true, precision: -1, error: "Fecha y hora no válidas" })
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Fecha y hora no válidas"),
  sessionId: sessionIdSchema.default(null),
});

// Every field again, not only the changed ones. Never cancelledAt: cancelling is
// its own action, so an edit cannot undo a cancellation.
// sessionId again without the default: a missing one would be ambiguous
// (keep the Session or unlink it?), so the form sends an id or null
export const updateEventSchema = createEventSchema.extend({
  eventId: idSchema,
  sessionId: sessionIdSchema,
});

// The server sets cancelledAt to now; there is no action to undo it
export const cancelEventSchema = z.object({
  eventId: idSchema,
});

// From the Prisma enum: a new state in the database reaches the schema by itself
export const spotRequestStatusSchema = z.enum(SpotRequestStatus);

// Spot Request transitions. Checked and applied by EventRepository (#147) in the
// transaction; Zod only checks the shape of each action:
//   Athlete  no row or withdrawn  -> pending              requestSpot
//   Athlete  pending or approved  -> withdrawn            withdrawSpot
//   Manager  pending              -> approved or rejected approveSpot, rejectSpot
//   Manager  approved             -> rejected             expelFromEvent
// rejected is final for that Event. Once the Event is cancelled or has started,
// no transition is allowed.

// The Athlete who asks or withdraws comes from the session, never from the client
export const requestSpotSchema = z.object({
  eventId: idSchema,
});

export const withdrawSpotSchema = z.object({
  eventId: idSchema,
});

// The Manager's three actions, one EventRepository operation each (#232):
// approve (approveSpot) and reject (rejectSpot) a pending request, expel
// (expelFromEvent) an approved one. Verbs, not states: each operation knows the
// state it starts from and the one it leaves
export const reviewSpotSchema = z.object({
  eventId: idSchema,
  // The Athlete whose request is reviewed: spot_requests.user_id in the database,
  // the athleteId of EventManagerView.spotRequests[] that the Manager picked
  athleteId: idSchema,
  action: z.enum(["approve", "reject", "expel"]),
});

// Health data: the messages are fixed texts, they never repeat what was sent
const feedbackBodySchema = z
  .string()
  .trim()
  .min(1, "El Feedback no puede estar vacío")
  .max(2000, "El Feedback no puede superar los 2000 caracteres");

// The Manager who writes comes from the login session. Zod cannot check the rest:
// createFeedback (feedback-repository) does it in its transaction. The Event is
// linked to a Template Session, has started and is not cancelled; the Athlete was
// approved, is still in the club and has health consent. At most one Feedback per
// Event, Athlete and Manager: the unique index answers duplicate
export const createFeedbackSchema = z.object({
  eventId: idSchema,
  // The Athlete who receives it
  athleteId: idSchema,
  body: feedbackBodySchema,
});

// Only the body changes: moving a Feedback to another Event or Athlete is not an edit.
// The service checks the same conditions as creating, health consent included
export const updateFeedbackSchema = z.object({
  feedbackId: idSchema,
  body: feedbackBodySchema,
});

export const deleteFeedbackSchema = z.object({
  feedbackId: idSchema,
});

// What each schema returns once valid (trimmed texts), for #147 and the Server Actions
export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type CancelEventInput = z.infer<typeof cancelEventSchema>;
export type RequestSpotInput = z.infer<typeof requestSpotSchema>;
export type WithdrawSpotInput = z.infer<typeof withdrawSpotSchema>;
export type ReviewSpotInput = z.infer<typeof reviewSpotSchema>;
export type CreateFeedbackInput = z.infer<typeof createFeedbackSchema>;
export type UpdateFeedbackInput = z.infer<typeof updateFeedbackSchema>;
export type DeleteFeedbackInput = z.infer<typeof deleteFeedbackSchema>;

// The text of a chat message, of an Event (#337) or a DM (#155): no spaces around
// it, 1 to 2000 characters
export const messageBodySchema = z
  .string()
  .trim()
  .min(1, "El mensaje no puede estar vacío")
  .max(2000, "El mensaje no puede superar los 2000 caracteres");

export const postEventMessageSchema = z.object({
  eventId: idSchema,
  body: messageBodySchema,
});

// Message ids are a bigserial: they travel as a string (JSON has no BigInt).
// Up to 18 digits, so it always fits a bigint
export const messageIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,17}$/, "Mensaje no válido")
  .transform((id) => BigInt(id));

export const deleteEventMessageSchema = z.object({
  eventId: idSchema,
  messageId: messageIdSchema,
});
