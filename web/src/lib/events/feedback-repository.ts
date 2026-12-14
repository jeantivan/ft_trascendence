// Feedback: a Manager's comment to one Athlete about an Event linked to a Template Session
// (#348). Health data: never in logs, SSE or notifications, which carry only ids.
//
// Owner of the feedback table: creating and reading Feedback goes only through this
// module (createFeedback, getFeedbackForManager, getFeedbackForAthlete), never through
// tx.feedback directly, because the checks on the Athlete (spot, club, consent), the audit
// and the locks live here, in one transaction. The role of who writes or reads is checked
// by the caller. Left as they are: the health data purge (purgeHealthData), the purge of
// expired clubs, the GDPR export and the demo seed (seed/feedback.ts). The purges delete
// in bulk, the export only reads the Feedback the user received and the seed writes demo
// data with nobody acting in the app. If editing and deleting Feedback are approved, they
// go in this module.

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { recordAudit as realRecordAudit } from "@/lib/gdpr/audit";
import { FEEDBACK_RECEIVED } from "@/lib/notifications/catalog";
import { notify as realNotify } from "@/lib/notifications/notify";
import { prisma } from "@/lib/prisma";
import type { AthleteFeedbackView, ManagerFeedbackView } from "./contracts";
import type { CreateFeedbackInput } from "./schemas";

// What the repository calls outside the feedback table: a test can make it fail
export interface FeedbackDependencies {
  notify: typeof realNotify;
  recordAudit: typeof realRecordAudit;
}

export type CreateFeedbackResult =
  | { ok: true; feedbackId: string }
  | {
      ok: false;
      reason:
        | "not-found"
        | "cancelled"
        // The Event is not linked to a Template Session (events.session_id), not the login session
        | "no-session"
        | "not-started"
        | "not-approved"
        | "not-member"
        | "no-consent"
        | "duplicate";
    };

// What the Manager reads on the Event's page: the Athletes who can receive Feedback, or why
// the Event cannot have it
export type ManagerFeedbackResult =
  | { ok: true; athletes: ManagerFeedbackView[] }
  | { ok: false; reason: "not-found" | "cancelled" | "no-session" | "not-started" };

// Prisma errors carry a `code` (P2002...); checked structurally, like organization-repository
function hasPrismaCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === code;
}

// The Event's fields that decide whether it can have Feedback, as $queryRaw returns them
type EventRow = { orgId: string; cancelledAt: Date | null; sessionId: string | null; startsAt: Date };

// Whether the Event can have Feedback now: the same check for writing it and for the Manager's read
type EventCheck =
  | { ok: true; orgId: string }
  | { ok: false; reason: "not-found" | "cancelled" | "no-session" | "not-started" };

// FOR SHARE: deleting, cancelling or editing the Event waits for this transaction, and
// this one waits for them and reads the Event already changed. FOR KEY SHARE would not
// be enough: it does not collide with the UPDATE of cancelling or editing
async function checkEventAdmitsFeedback(
  tx: Prisma.TransactionClient,
  eventId: string,
  now: Date,
): Promise<EventCheck> {
  // $queryRaw returns the column names as they are: the alias gives them in camelCase
  const events = await tx.$queryRaw<EventRow[]>`
    SELECT org_id AS "orgId", cancelled_at AS "cancelledAt", session_id AS "sessionId", starts_at AS "startsAt"
    FROM events WHERE id = ${eventId}::uuid FOR SHARE`;
  if (events.length === 0) {
    return { ok: false, reason: "not-found" };
  }
  if (events[0].cancelledAt !== null) {
    return { ok: false, reason: "cancelled" };
  }
  // Only an Event linked to a Template Session can have Feedback
  if (events[0].sessionId === null) {
    return { ok: false, reason: "no-session" };
  }
  // Same boundary as createEvent: starting at now already counts as started
  if (events[0].startsAt > now) {
    return { ok: false, reason: "not-started" };
  }
  return { ok: true, orgId: events[0].orgId };
}

// Known limit (#238): the callers (createFeedbackAction, getEventFeedback) check the Manager's
// role before the transaction, as in #251. A Manager who loses the role in between still
// writes or reads that once, and the audit row records them as manager
export class PrismaFeedbackRepository {
  // The client comes in from outside, like the other repositories: a test can pass its own
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly deps: FeedbackDependencies = { notify: realNotify, recordAudit: realRecordAudit },
  ) {}

  // managerId comes from the session, never from the form
  async createFeedback(managerId: string, input: CreateFeedbackInput, now: Date): Promise<CreateFeedbackResult> {
    try {
      // return await: without await the rejected Promise would leave the function without
      // passing through the catch below
      return await this.createInTransaction(managerId, input, now);
    } catch (error) {
      // Caught here, outside: after the error Postgres aborts the transaction and any statement
      // still inside it fails (25P02). The unique index of (Event, Athlete, Manager) is the only
      // one this transaction can break: notifications and audit_log only have generated ids
      if (hasPrismaCode(error, "P2002")) {
        return { ok: false, reason: "duplicate" };
      }
      throw error;
    }
  }

  private async createInTransaction(
    managerId: string,
    input: CreateFeedbackInput,
    now: Date,
  ): Promise<CreateFeedbackResult> {
    return this.db.$transaction(
      async (tx): Promise<CreateFeedbackResult> => {
        // FOR UPDATE on the Athlete's row, the one that purgeHealthData and withdrawing the health
        // consent lock: if they come first, this waits and reads the consent already removed; if this
        // comes first, they wait for the Feedback. Before reading the spot and the membership, so that
        // leaving the club (which locks this row first) or deleting the account cannot happen in between.
        // Before the Event too (ADR 0004, #389): sending a message to its chat locks this row and then
        // the Event, and in the other order the two would wait for each other (40P01).
        // Known limit (#238): with an Event that has not started, an operation on it or on its Spot
        // Requests that tells the Athlete waits for this row while it holds the Event, and Postgres
        // aborts one of the two (40P01). The form only shows once the Event started, when none tells anyone
        const athletes = await tx.$queryRaw<{ healthConsentAt: Date | null }[]>`
          SELECT health_consent_at AS "healthConsentAt" FROM users WHERE id = ${input.athleteId}::uuid FOR UPDATE`;
        const event = await checkEventAdmitsFeedback(tx, input.eventId, now);
        if (!event.ok) {
          return event;
        }
        // No lock: once the Event has started, no operation changes its spots
        // (approving, withdrawing, expelling and leaving the club refuse it)
        const spot = await tx.spotRequest.findUnique({
          where: { eventId_userId: { eventId: input.eventId, userId: input.athleteId } },
          select: { status: true },
        });
        if (spot?.status !== "approved") {
          return { ok: false, reason: "not-approved" };
        }
        // Still in the club, with any role
        const membership = await tx.membership.findUnique({
          where: { userId_orgId: { userId: input.athleteId, orgId: event.orgId } },
          select: { role: true },
        });
        if (membership === null) {
          return { ok: false, reason: "not-member" };
        }
        // athletes[0] exists here: without their row in users there is no spot either (Cascade)
        if (athletes[0].healthConsentAt === null) {
          return { ok: false, reason: "no-consent" };
        }
        // Known limit (#238): the foreign key on manager_id locks the Manager's row (FOR KEY SHARE)
        // while this transaction holds the Event. If that Manager deletes their account at that very
        // moment and created this Event, the deletion locks users first and then the Event (SET NULL
        // of created_by, ADR 0004): Postgres aborts one of the two (40P01) and nothing is lost
        const feedback = await tx.feedback.create({
          data: { eventId: input.eventId, athleteId: input.athleteId, managerId, body: input.body },
          select: { id: true },
        });
        // In the same transaction (ADR 0001): if it fails, the Feedback goes too. Only ids:
        // the body is health data and never goes in a notification
        await this.deps.notify(tx, {
          userId: input.athleteId,
          type: FEEDBACK_RECEIVED,
          payload: { orgId: event.orgId, eventId: input.eventId, feedbackId: feedback.id },
        });
        // A Manager writing health data about another person (#36): in the same transaction, so
        // without its audit row the Feedback is not saved either. Ids only, never the body
        await this.deps.recordAudit(tx, {
          actorId: managerId,
          actorRole: "manager",
          action: "create",
          resource: "feedback",
          resourceId: feedback.id,
          subjectId: input.athleteId,
        });
        return { ok: true, feedbackId: feedback.id };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  // managerId comes from the session, never from the request
  async getFeedbackForManager(managerId: string, eventId: string, now: Date): Promise<ManagerFeedbackResult> {
    return this.db.$transaction(
      async (tx): Promise<ManagerFeedbackResult> => {
        // tx, never this.db: with another connection the FOR SHARE would be released at once
        const event = await checkEventAdmitsFeedback(tx, eventId, now);
        if (!event.ok) {
          return event;
        }
        const spots = await tx.spotRequest.findMany({
          where: {
            eventId,
            status: "approved",
            user: {
              // Still in the Event's club, with any role: some = at least one membership that matches
              memberships: { some: { orgId: event.orgId } },
              // Health consent kept (matrix #2): without it the Manager stops seeing their Feedback,
              // which stays saved. not: null is IS NOT NULL in SQL.
              // Known limit (#238): unlike createFeedback, this read does not lock the Athlete's row
              // (FOR UPDATE). If they withdraw consent or purge their health data at that very moment,
              // this response can still show their Feedback, read just before; the next load no
              // longer does, and this read is audited anyway
              healthConsentAt: { not: null },
            },
          },
          // Oldest Spot Request first, like spotRequests in getEventForManager
          orderBy: { createdAt: "asc" },
          select: {
            userId: true,
            user: {
              select: {
                nick: true,
                // Only this Manager's Feedback in this Event: 0 or 1 by the unique index
                feedbackReceived: { where: { eventId, managerId }, select: { id: true, body: true, createdAt: true } },
              },
            },
          },
        });
        const athletes: ManagerFeedbackView[] = [];
        for (const spot of spots) {
          // [0] of an empty array is undefined, not an error: ?? turns it into null
          const feedback = spot.user.feedbackReceived[0] ?? null;
          // A Manager reading health data about another person (#36): in the same transaction, so
          // without its audit row the read returns nothing. Ids only, never the body
          if (feedback !== null) {
            await this.deps.recordAudit(tx, {
              actorId: managerId,
              actorRole: "manager",
              action: "read",
              resource: "feedback",
              resourceId: feedback.id,
              subjectId: spot.userId,
            });
          }
          athletes.push({ athleteId: spot.userId, athleteNick: spot.user.nick ?? "", feedback });
        }
        return { ok: true, athletes };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  // athleteId comes from the login session: the Athlete reads only the Feedback they received.
  // The Event is not checked, unlike in the Manager's read: an Event that does not admit Feedback
  // has none. Feedback needs a started Event linked to a Template Session; once started, the
  // Event cannot be cancelled or edited, and its Session cannot be deleted while the Event is not
  // cancelled. A deleted Event leaves event_id null, so no Feedback matches its id
  async getFeedbackForAthlete(athleteId: string, eventId: string): Promise<AthleteFeedbackView[]> {
    const rows = await this.db.feedback.findMany({
      where: { eventId, athleteId },
      // Oldest first, like the Manager's read. Without ORDER BY, Postgres promises no order
      orderBy: { createdAt: "asc" },
      select: { id: true, eventId: true, body: true, createdAt: true, manager: { select: { nick: true } } },
    });
    const feedback: AthleteFeedbackView[] = [];
    for (const row of rows) {
      feedback.push({
        id: row.id,
        eventId: row.eventId,
        // manager is null when the Manager deleted their account (SetNull on manager_id): only
        // then is managerNick null. A Manager without a nick gives "", like athleteNick
        managerNick: row.manager === null ? null : (row.manager.nick ?? ""),
        body: row.body,
        createdAt: row.createdAt,
      });
    }
    return feedback;
  }
}

// The one the Server Actions and the pages use, like eventRepository: the real client and dependencies
export const feedbackRepository = new PrismaFeedbackRepository();
