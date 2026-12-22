import type { Prisma, PrismaClient, SessionType } from "@/generated/prisma/client";
import { recordAdminAction } from "@/lib/gdpr/record-admin-action";
import {
  EVENT_CANCELLED,
  EVENT_CREATED,
  EVENT_DELETED,
  EVENT_SPOT_APPROVED,
  EVENT_SPOT_EXPELLED,
  EVENT_SPOT_REJECTED,
  EVENT_SPOT_REQUESTED,
  EVENT_UPDATED,
} from "@/lib/notifications/catalog";
import { notify as realNotify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import { normalizeId } from "@/lib/org/schemas";
import { prisma } from "@/lib/prisma";
import { hasPendingReports as realHasPendingReports } from "@/lib/social/has-pending-reports";
import type { EventManagerView, EventMemberView } from "./contracts";
import { publishEventAttendees as realPublishEventAttendees } from "./publish-event-attendees";

// What the repository calls besides the database (#327): the real functions in
// production; in the tests, fakes that record what they receive, or the real ones
// when the test needs Postgres to send the announcement (#351)
export interface EventDependencies {
  notify: typeof realNotify;
  // Announces the Event's number of attendees to the club, live (#351)
  publishEventAttendees: typeof realPublishEventAttendees;
  // Whether the Event's chat has a pending report, which blocks its deletion (#352)
  hasPendingReports: typeof realHasPendingReports;
}

// What the repository receives to create or edit an Event: already validated by
// Zod and with startsAt already converted from the club's time zone (Fase 3)
export interface EventData {
  title: string;
  location: string;
  startsAt: Date;
  // null: a meetup without a Training Template
  sessionId: string | null;
}

// An expected failure is a value, not an exception: the caller checks ok and,
// if false, turns reason into a message. Exceptions are only for the unexpected
export type CreateEventResult =
  | { ok: true; eventId: string }
  // startsAt is now or earlier: the Event would be born already started
  | { ok: false; reason: "starts-in-the-past" }
  // The linked Session does not exist, is from another club or is not a
  // Template Session of the Group (no athleteId). One reason for all three:
  // the caller cannot tell whether another club's Session exists
  | { ok: false; reason: "invalid-session" };

// The reasons in the fixed order of the spec: when several apply, the first wins
export type UpdateEventResult =
  | { ok: true }
  // Does not exist or is from another club
  | { ok: false; reason: "not-found" }
  // A cancelled Event is history: it is not edited
  | { ok: false; reason: "cancelled" }
  // startsAt is now or earlier: it may already have Feedback
  | { ok: false; reason: "started" }
  // The new startsAt is now or earlier: the Event would be frozen by accident
  | { ok: false; reason: "starts-in-the-past" }
  // As in CreateEventResult: one reason for the three cases
  | { ok: false; reason: "invalid-session" };

export type CancelEventResult =
  // changed false: it was already cancelled, and keeps the first date. So a
  // double click is not an error
  | { ok: true; changed: boolean }
  // Does not exist or is from another club
  | { ok: false; reason: "not-found" }
  // startsAt is now or earlier: no Feedback may hang from a cancelled Event
  | { ok: false; reason: "started" };

// The Athlete asks for a spot (#232). changed false: the request was already
// pending or approved, so a double click is not an error
export type RequestSpotResult =
  | { ok: true; changed: boolean }
  // Does not exist or is from another club
  | { ok: false; reason: "not-found" }
  // A cancelled Event takes no requests, not even a repeated one
  | { ok: false; reason: "cancelled" }
  // startsAt is now or earlier: too late to ask
  | { ok: false; reason: "started" }
  // A rejection is for good for that Event (CONTEXT.md): the UI says so
  | { ok: false; reason: "rejected" };

// The Athlete withdraws their Spot Request (#232). changed false: it was
// already withdrawn
export type WithdrawSpotResult =
  | { ok: true; changed: boolean }
  // Does not exist or is from another club. Before no-request, so another
  // club's Event never shows it exists
  | { ok: false; reason: "not-found" }
  // As in RequestSpotResult: with the Event cancelled or started, the spot stays
  // as it was, not even a repetition passes
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "started" }
  // The Athlete never asked: the UI shows no "withdraw" then, but a Server
  // Action can be called directly
  | { ok: false; reason: "no-request" }
  // Rejected stays rejected: withdrawing it would open a way to ask again
  | { ok: false; reason: "rejected" };

// The Manager's three actions (#232): approveSpot, rejectSpot and
// expelFromEvent share it, as they have the same reasons.
// Known limit (#238): the caller checks the Manager's role before the transaction,
// as in #251. A Manager who loses the role in between still gets the action done
export type ReviewSpotResult =
  | { ok: true; changed: boolean }
  // Does not exist or is from another club
  | { ok: false; reason: "not-found" }
  // With the Event cancelled or started, no spot is reviewed
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "started" }
  // No Spot Request: the Athlete deleted their account after the list was loaded
  | { ok: false; reason: "no-request" }
  // The request is not in the state the decision starts from: another Manager
  // or the Athlete got there first. The Server Action shows its message, which asks
  // to reload the page: a Server Action has no HTTP status, so this is the 409 of #238
  | { ok: false; reason: "status-changed" };

// Who deletes: only the Admin's deletion is audited (Marta, question e of #147:
// the Privacy Policy, section 7, promises nothing more), so only the Admin carries an id
export type DeleteEventActor = { kind: "manager" } | { kind: "admin"; adminId: string };

export type DeleteEventResult =
  | { ok: true }
  // Does not exist or is from another club
  | { ok: false; reason: "not-found" }
  // Its chat has a pending report: the Admin must decide it first, or the
  // cascade would delete the reported message (#352). The 409 of #156
  | { ok: false; reason: "pending-reports" };

// Event and its chat (#231). It does not know roles: the caller checks the
// permission first (requireOrgRole / requireOrgResource). Every operation takes
// orgId: an Event of another club is treated as if it did not exist
export interface EventRepository {
  // createdBy comes from the session, never from the client. now is a parameter,
  // not the clock, so the tests and the seed choose it
  createEvent(
    orgId: string,
    createdBy: string,
    data: EventData,
    now: Date,
  ): Promise<CreateEventResult>;

  // data has every field, not only the changed ones. Never touches cancelledAt
  updateEvent(
    orgId: string,
    eventId: string,
    data: EventData,
    now: Date,
  ): Promise<UpdateEventResult>;

  // Sets cancelledAt to now, only before it starts. Already cancelled comes
  // before started in the fixed order: a second cancel after the start is
  // still { ok: true, changed: false }
  cancelEvent(orgId: string, eventId: string, now: Date): Promise<CancelEventResult>;

  // At any moment, started or cancelled too: now never stops the deletion, a pending
  // report in its chat does (#352). Its chat and Spot Requests go with it; its Feedback
  // stays, without the Event
  deleteEvent(
    orgId: string,
    eventId: string,
    actor: DeleteEventActor,
    now: Date,
  ): Promise<DeleteEventResult>;

  // The Athlete's Spot Request becomes pending. athleteId comes from the session
  requestSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<RequestSpotResult>;

  // The Athlete's Spot Request becomes withdrawn. The row stays: asking again
  // reuses it
  withdrawSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<WithdrawSpotResult>;

  // A pending Spot Request becomes approved, and the Athlete becomes an active
  // participant of the Event's chat. athleteId is the one the Manager chose
  // from EventManagerView.spotRequests
  approveSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult>;

  // A pending Spot Request becomes rejected, for good for that Event. Only from
  // pending: an approved one is status-changed, so a rejection never expels
  rejectSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult>;

  // An approved Spot Request becomes rejected, and the Athlete leaves the chat:
  // the row stays with removedAt, as when withdrawing. Only from approved: a
  // pending one is status-changed, so an expulsion never rejects a request
  expelFromEvent(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult>;

  // The Events of the club that start in [from, to): from included, to left out,
  // so two weeks in a row never share an Event. Ordered by startsAt, cancelled
  // ones included, no size limit. For members, Managers and the Admin alike
  listEvents(
    orgId: string,
    viewerId: string,
    range: { from: Date; to: Date },
  ): Promise<EventMemberView[]>;

  // null: the Event does not exist or is from another club
  getEventForMember(
    orgId: string,
    eventId: string,
    viewerId: string,
  ): Promise<EventMemberView | null>;

  // The only read that says who asked: the Spot Requests with their nick, oldest
  // first. The caller checks event.readAttendees. null: does not exist or another club
  getEventForManager(orgId: string, eventId: string): Promise<EventManagerView | null>;

  // The only operation without orgId: it finds the club, so findOrgResource +
  // requireOrgResource can check the permission. findOrgResource already turns a
  // malformed id into null before calling it. null: no Event with that id
  findEventOrg(eventId: string): Promise<{ id: string; orgId: string } | null>;
}

// What every read of an Event selects: its own fields and how many spots are
// approved, as a COUNT in Postgres: how many, never who (#2).
// satisfies checks it is a valid select but keeps its exact type, so Prisma
// still knows which fields come back. A ": Prisma.EventSelect" would lose that
const EVENT_FIELDS = {
  id: true,
  orgId: true,
  title: true,
  location: true,
  startsAt: true,
  sessionId: true,
  cancelledAt: true,
  _count: { select: { spotRequests: { where: { status: "approved" } } } },
} satisfies Prisma.EventSelect;

// What listEvents and getEventForMember read: the shared fields plus the
// viewer's own Spot Request (0 or 1 rows, the key is (event_id, user_id))
function memberSelect(viewerId: string) {
  return {
    ...EVENT_FIELDS,
    spotRequests: { where: { userId: viewerId }, select: { status: true } },
  } satisfies Prisma.EventSelect;
}

// The row Prisma returns for that select: only the fields it asks for
type MemberRow = Prisma.EventGetPayload<{ select: ReturnType<typeof memberSelect> }>;

// Rest: fields is the row without _count and spotRequests
function toMemberView({ _count, spotRequests, ...fields }: MemberRow): EventMemberView {
  return {
    ...fields,
    approvedCount: _count.spotRequests,
    mySpotRequest: spotRequests[0]?.status ?? null,
  };
}

// The Sessions an Event can be linked to: a Template Session of a Group (no athleteId) of the
// same club (#147, question f). One where for sessionIsValid and listTemplateSessions, so the
// /events form never offers a Session that createEvent then rejects with invalid-session
function linkableSessions(orgId: string) {
  return { orgId, origin: "template", athleteId: null } satisfies Prisma.TrainingSessionWhereInput;
}

// The production EventRepository, on Postgres
export class PrismaEventRepository implements EventRepository {
  // The client comes in from outside, like the other repositories: a test can pass its own
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly deps: EventDependencies = {
      notify: realNotify,
      publishEventAttendees: realPublishEventAttendees,
      hasPendingReports: realHasPendingReports,
    },
  ) {}

  async createEvent(
    orgId: string,
    createdBy: string,
    data: EventData,
    now: Date,
  ): Promise<CreateEventResult> {
    // Starting at now already counts as started
    if (data.startsAt <= now) {
      return { ok: false, reason: "starts-in-the-past" };
    }
    if (data.sessionId !== null && !(await this.sessionIsValid(orgId, data.sessionId))) {
      return { ok: false, reason: "invalid-session" };
    }
    // The Event, its chat and the notifications in one transaction (#443): if one fails,
    // nothing is kept, so no Event is left without its chat. The checks above only read:
    // they stay outside, as in updateEvent
    return this.db.$transaction(async (tx): Promise<CreateEventResult> => {
      const event = await tx.event.create({
        data: {
          orgId,
          createdBy,
          title: data.title,
          location: data.location,
          startsAt: data.startsAt,
          sessionId: data.sessionId,
          conversation: { create: { kind: "event" } },
        },
        select: { id: true },
      });
      // The whole club but the author. Known limit (#238): a deadlock or P2003 with an
      // account deletion, see notifyClubMembers. Someone who joins the club while the Event is
      // being created may get no notification, but sees the Event in the list
      await notifyClubMembers(tx, this.deps.notify, {
        orgId,
        roles: ["manager", "athlete"],
        excludeUserId: createdBy,
        type: EVENT_CREATED,
        payload: { orgId, eventId: event.id },
      });
      return { ok: true, eventId: event.id };
    });
  }

  async updateEvent(
    orgId: string,
    eventId: string,
    data: EventData,
    now: Date,
  ): Promise<UpdateEventResult> {
    // The new data first, in the same order as createEvent. null: it is fine
    let dataReason: "starts-in-the-past" | "invalid-session" | null = null;
    if (data.startsAt <= now) {
      dataReason = "starts-in-the-past";
    } else if (data.sessionId !== null && !(await this.sessionIsValid(orgId, data.sessionId))) {
      dataReason = "invalid-session";
    }
    // The write and its notifications in one transaction, as in cancelEvent (#327).
    // The checks above only read and do not need the Event row: they stay outside
    return this.db.$transaction(async (tx): Promise<UpdateEventResult> => {
      if (dataReason === null) {
        // Locked first, then read: of two saves at once, the second waits here for the
        // first one's commit and compares with what it saved, so it tells nobody again.
        // before is null when there is no such Event: the updateMany then writes nothing
        await this.lockEvent(tx, orgId, eventId);
        const before = await tx.event.findFirst({
          where: { id: eventId, orgId },
          select: { title: true, location: true, startsAt: true, sessionId: true },
        });
        // A Date is an object: !== would compare which object, getTime() the moment
        const changed =
          before !== null &&
          (before.title !== data.title ||
            before.location !== data.location ||
            before.startsAt.getTime() !== data.startsAt.getTime() ||
            before.sessionId !== data.sessionId);
        // The same compare-and-swap as cancelEvent: a cancel that lands between a
        // check and the write can never let the edit through
        const { count } = await tx.event.updateMany({
          where: { id: eventId, orgId, cancelledAt: null, startsAt: { gt: now } },
          // Field by field and not data whole: an object may carry more fields than
          // its type says, and cancelledAt must never change here
          data: {
            title: data.title,
            location: data.location,
            startsAt: data.startsAt,
            sessionId: data.sessionId,
          },
        });
        if (count === 1) {
          // Saving the same data again tells nobody. Known limit (#238): the same as in cancelEvent
          if (changed) {
            await this.notifyEventAthletes(tx, orgId, eventId, EVENT_UPDATED);
          }
          return { ok: true };
        }
      }
      // Nothing written: read why. The state of the Event comes before the new
      // data in the fixed order. startsAt too: the updateMany may not have run
      const event = await tx.event.findFirst({
        where: { id: eventId, orgId },
        select: { cancelledAt: true, startsAt: true },
      });
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      if (dataReason !== null) {
        return { ok: false, reason: dataReason };
      }
      // The updateMany wrote nothing, yet every check passes: it should never happen
      throw new Error(`updateEvent wrote nothing for Event ${eventId} without a reason`);
    });
  }

  // Whether a Session can be linked to an Event of that club (linkableSessions).
  // Shared by createEvent and updateEvent. Known limit (#238): a Session deleted
  // between this read and the write makes it throw P2003 (foreign key) instead
  // of returning invalid-session
  private async sessionIsValid(orgId: string, sessionId: string): Promise<boolean> {
    const session = await this.db.trainingSession.findFirst({
      where: { id: sessionId, ...linkableSessions(orgId) },
      select: { id: true },
    });
    return session !== null;
  }

  async cancelEvent(orgId: string, eventId: string, now: Date): Promise<CancelEventResult> {
    // Check and write in one UPDATE ... WHERE, like a compare-and-swap: of two
    // cancels at the same time (a double click) only one finds cancelledAt null,
    // so the second can never overwrite the first date. updateMany and not
    // update: the where has fields that are not unique, and 0 rows is no error.
    // In a transaction with the notifications: if one fails, the cancel is undone too (#327)
    return this.db.$transaction(async (tx): Promise<CancelEventResult> => {
      const { count } = await tx.event.updateMany({
        where: { id: eventId, orgId, cancelledAt: null, startsAt: { gt: now } },
        data: { cancelledAt: now },
      });
      if (count === 1) {
        // The UPDATE keeps the Event row locked until the commit, and every write to
        // spot_requests locks its Event first: the list notifyEventAthletes reads cannot
        // change before the commit.
        // Known limit (#238): an Athlete who deletes their account between notify's read
        // of their users row and its insert makes the insert fail on the foreign key
        // (P2003). No deadlock: this only reads the Spot Requests and holds no lock the
        // deletion waits for. Nothing is saved and the Manager cancels again
        await this.notifyEventAthletes(tx, orgId, eventId, EVENT_CANCELLED);
        return { ok: true, changed: true };
      }
      // Nothing changed: read why, in the fixed order
      const event = await tx.event.findFirst({
        where: { id: eventId, orgId },
        select: { cancelledAt: true },
      });
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: true, changed: false };
      }
      return { ok: false, reason: "started" };
    });
  }

  async deleteEvent(
    orgId: string,
    eventId: string,
    actor: DeleteEventActor,
    now: Date,
  ): Promise<DeleteEventResult> {
    // The deletion, the notifications and the Admin's audit row in one transaction:
    // if one fails, the rollback brings the Event back and the error goes up
    return this.db.$transaction(async (tx): Promise<DeleteEventResult> => {
      // The lock first: no Spot Request can change until the commit
      const event = await this.lockEvent(tx, orgId, eventId);
      if (event === null) {
        // A deletion that did not happen is not audited
        return { ok: false, reason: "not-found" };
      }
      // For everyone, the Admin too, and at any time (#352). Before the notifications
      // and the audit: a refused deletion tells nobody and is not audited.
      // Known limit (#238): a report created after this check goes with the chat in the
      // cascade (see hasPendingReports)
      if (await this.deps.hasPendingReports(tx, eventId)) {
        return { ok: false, reason: "pending-reports" };
      }
      // Only an Event still to come and not cancelled is told: once it started (startsAt
      // <= now, as in cancelEvent) its deletion changes nothing for the Athletes, and the
      // cancel already told them
      if (event.cancelledAt === null && event.startsAt > now) {
        // Before the DELETE: the Spot Requests go with the Event, and the DELETE locks them.
        // After it, an Athlete deleting their account would hold their users row and wait
        // for their Spot Request, while the insert of notify waits for that users row: a
        // deadlock. Known limit (#238): if the account deletion gets to the users row first,
        // the insert fails on the foreign key (P2003). Nothing is saved and the Manager deletes again
        await this.notifyEventAthletes(tx, orgId, eventId, EVENT_DELETED);
      }
      // delete and not deleteMany: the lock above found the row. Postgres deletes its chat
      // and Spot Requests too (onDelete: Cascade) and sets event_id to null in its
      // Feedback (SetNull)
      await tx.event.delete({ where: { id: eventId } });
      if (actor.kind === "admin") {
        await recordAdminAction(tx, {
          adminId: actor.adminId,
          action: "delete",
          resource: "event",
          // resource_id is a text column: Postgres would keep an upper-case id as it came.
          // The uuid columns need nothing: Postgres compares them by value and returns
          // them in lower case
          resourceId: normalizeId(eventId),
        });
      }
      return { ok: true };
    });
  }

  // Tells every Athlete whose Spot Request of the Event is approved or pending, inside
  // the caller's transaction: if one notify fails, the change is undone too (#327).
  // Shared by updateEvent, cancelEvent and deleteEvent, which tell the same people
  private async notifyEventAthletes(
    tx: Prisma.TransactionClient,
    orgId: string,
    eventId: string,
    type: string,
  ): Promise<void> {
    const requests = await tx.spotRequest.findMany({
      where: { eventId, status: { in: ["approved", "pending"] } },
      select: { userId: true },
    });
    for (const request of requests) {
      await this.deps.notify(tx, { userId: request.userId, type, payload: { orgId, eventId } });
    }
  }

  // The first step of every Spot Request operation and of updateEvent, inside its
  // transaction. It locks the Event row until the commit, so the operations on one
  // Event go one at a time, and it reads the row after the lock, so it sees what the
  // one before saved: what was read before the lock may already be old.
  // FOR NO KEY UPDATE and not FOR UPDATE: the foreign keys pointing at the Event only
  // take FOR KEY SHARE, which this lock does not block. createFeedback waits for it all
  // the same: its FOR SHARE collides with this lock (#348). null: no such Event in this club.
  // Every write to spot_requests locks its Event first: here, or withdrawMemberSpots
  // when someone leaves the club. That is why the updates need no where status (rule 3
  // of #238): the state read after the lock cannot change before the update. A new
  // write that skips the lock breaks this
  private async lockEvent(
    tx: Prisma.TransactionClient,
    orgId: string,
    eventId: string,
  ): Promise<{ cancelledAt: Date | null; startsAt: Date } | null> {
    // $queryRaw keeps the column names of Postgres: AS gives them the camelCase ones
    const rows = await tx.$queryRaw<{ cancelledAt: Date | null; startsAt: Date }[]>`
      SELECT cancelled_at AS "cancelledAt", starts_at AS "startsAt"
      FROM events
      WHERE id = ${eventId}::uuid AND org_id = ${orgId}::uuid
      FOR NO KEY UPDATE`;
    return rows[0] ?? null;
  }

  // Known limit (#238): the caller checks that the Athlete is a member before the
  // transaction. If leaving the club (#150) commits in between, a pending request of
  // someone no longer in the club stays. The chat does not let them in: it checks
  // the membership (Jacobo, answer d of #147)
  async requestSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<RequestSpotResult> {
    return this.db.$transaction(async (tx): Promise<RequestSpotResult> => {
      // The Event first, in the fixed order. An INSERT has no WHERE: the foreign
      // key only checks the Event exists, not that it is of this club
      const event = await this.lockEvent(tx, orgId, eventId);
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      // Starting at now already counts as started
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      // eventId_userId: the name Prisma gives the primary key @@id([eventId, userId])
      const existing = await tx.spotRequest.findUnique({
        where: { eventId_userId: { eventId, userId: athleteId } },
        select: { status: true },
      });
      if (existing?.status === "rejected") {
        return { ok: false, reason: "rejected" };
      }
      // Already pending or approved: a double click, nothing is written. An
      // approved Athlete keeps their spot
      if (existing?.status === "pending" || existing?.status === "approved") {
        return { ok: true, changed: false };
      }
      // createdAt is now and not the default now() of Postgres: the caller
      // chooses the moment, and the Manager's list orders by it
      if (existing === null) {
        await tx.spotRequest.create({
          data: { eventId, userId: athleteId, status: "pending", createdAt: now },
        });
      } else {
        // Asking again after withdrawing: the same row (the key is (event_id, user_id)),
        // as a new request that goes to the end of the Manager's list
        await tx.spotRequest.update({
          where: { eventId_userId: { eventId, userId: athleteId } },
          data: { status: "pending", createdAt: now },
        });
      }
      // The club's Managers, told in the same transaction: if a notification fails, the
      // request is undone too (#327).
      // Known limit (#238): notify locks each Manager's users row (KEY SHARE, foreign key)
      // after the Event's lock; deleting an account goes the other way (users, then the
      // Events it created). A Manager deleting their account at that moment makes this
      // throw, a deadlock (40P01) or a foreign key error: nothing is saved, the Athlete asks again
      const managers = await tx.membership.findMany({
        where: { orgId, role: "manager" },
        select: { userId: true },
      });
      for (const manager of managers) {
        await this.deps.notify(tx, {
          userId: manager.userId,
          type: EVENT_SPOT_REQUESTED,
          payload: { orgId, eventId },
        });
      }
      return { ok: true, changed: true };
    });
  }

  async withdrawSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<WithdrawSpotResult> {
    return this.db.$transaction(async (tx): Promise<WithdrawSpotResult> => {
      // The Event first, in the fixed order
      const event = await this.lockEvent(tx, orgId, eventId);
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      // Starting at now already counts as started
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      // The state before: what to do depends on it
      const existing = await tx.spotRequest.findUnique({
        where: { eventId_userId: { eventId, userId: athleteId } },
        select: { status: true },
      });
      if (existing === null) {
        return { ok: false, reason: "no-request" };
      }
      if (existing.status === "rejected") {
        return { ok: false, reason: "rejected" };
      }
      // Already withdrawn: a double click, nothing is written
      if (existing.status === "withdrawn") {
        return { ok: true, changed: false };
      }
      await tx.spotRequest.update({
        where: { eventId_userId: { eventId, userId: athleteId } },
        data: { status: "withdrawn" },
      });
      // An approved Athlete leaves the chat: the row stays with removedAt, so they
      // still read the history (#155). updateMany: 0 rows is no error, the result
      // is the same, no active participant. A pending one was never in it
      if (existing.status === "approved") {
        await tx.conversationParticipant.updateMany({
          where: { userId: athleteId, conversation: { eventId } },
          data: { removedAt: now },
        });
        // One attendee less, after the writes and in the same transaction, as in
        // approveSpot. Only here: a pending one was never counted
        await this.deps.publishEventAttendees(tx, orgId, eventId);
      }
      return { ok: true, changed: true };
    });
  }

  async approveSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult> {
    // One transaction: if letting the Athlete into the chat fails, the approval
    // is undone too, so no approved spot is left without its chat
    return this.db.$transaction(async (tx): Promise<ReviewSpotResult> => {
      // The Event first, in the fixed order
      const event = await this.lockEvent(tx, orgId, eventId);
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      // Starting at now already counts as started
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      // Then the Spot Request
      const existing = await tx.spotRequest.findUnique({
        where: { eventId_userId: { eventId, userId: athleteId } },
        select: { status: true },
      });
      if (existing === null) {
        return { ok: false, reason: "no-request" };
      }
      // Already approved: a double click, or another Manager with the same decision
      if (existing.status === "approved") {
        return { ok: true, changed: false };
      }
      // Only a pending request is approved: anything else changed since the
      // Manager loaded the list
      if (existing.status !== "pending") {
        return { ok: false, reason: "status-changed" };
      }
      // findUnique: event_id is unique in conversations, one chat per Event
      const chat = await tx.conversation.findUnique({
        where: { eventId },
        select: { id: true },
      });
      // createEvent creates the Event and its chat together: it should never happen
      if (chat === null) {
        throw new Error(`Event ${eventId} has no chat`);
      }
      await tx.spotRequest.update({
        where: { eventId_userId: { eventId, userId: athleteId } },
        data: { status: "approved" },
      });
      // upsert: the row may exist from an earlier approval (they withdrew and came
      // back). Then it is made active again, keeping the chat history.
      // Known limit (#238): if the Athlete deletes their account at the same moment,
      // it can deadlock. The upsert waits for their users row (foreign key), which
      // the deletion holds, and the deletion's cascade waits for this Spot Request.
      // Postgres aborts one of them (40P01) and the Manager tries again
      await tx.conversationParticipant.upsert({
        where: { conversationId_userId: { conversationId: chat.id, userId: athleteId } },
        create: { conversationId: chat.id, userId: athleteId, removedAt: null },
        update: { removedAt: null },
      });
      // One more attendee. After the writes, so the count includes this approval, and
      // in the same transaction: Postgres sends it on commit, never on a rollback
      await this.deps.publishEventAttendees(tx, orgId, eventId);
      // In the same transaction, as in requestSpot. No new lock: the upsert above
      // already holds the Athlete's users row (foreign key)
      await this.deps.notify(tx, {
        userId: athleteId,
        type: EVENT_SPOT_APPROVED,
        payload: { orgId, eventId },
      });
      return { ok: true, changed: true };
    });
  }

  async rejectSpot(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult> {
    return this.db.$transaction(async (tx): Promise<ReviewSpotResult> => {
      // The Event first, in the fixed order
      const event = await this.lockEvent(tx, orgId, eventId);
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      // Starting at now already counts as started
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      // Then the Spot Request
      const existing = await tx.spotRequest.findUnique({
        where: { eventId_userId: { eventId, userId: athleteId } },
        select: { status: true },
      });
      if (existing === null) {
        return { ok: false, reason: "no-request" };
      }
      // Already rejected: a double click, or another Manager with the same decision
      if (existing.status === "rejected") {
        return { ok: true, changed: false };
      }
      // Only a pending request is rejected: an approved one would be an expulsion
      if (existing.status !== "pending") {
        return { ok: false, reason: "status-changed" };
      }
      // A pending request was never in the chat: nothing to do there
      await tx.spotRequest.update({
        where: { eventId_userId: { eventId, userId: athleteId } },
        data: { status: "rejected" },
      });
      // Known limit (#238): here notify takes the first lock on the Athlete's users row
      // (KEY SHARE, foreign key). If the Athlete deletes their account at the same moment,
      // it can deadlock: notify waits for their users row, which the deletion holds, and
      // the deletion's cascade waits for this Spot Request. Postgres aborts one of them
      // (40P01) and the Manager tries again
      await this.deps.notify(tx, {
        userId: athleteId,
        type: EVENT_SPOT_REJECTED,
        payload: { orgId, eventId },
      });
      return { ok: true, changed: true };
    });
  }

  async expelFromEvent(
    orgId: string,
    eventId: string,
    athleteId: string,
    now: Date,
  ): Promise<ReviewSpotResult> {
    return this.db.$transaction(async (tx): Promise<ReviewSpotResult> => {
      // The Event first, in the fixed order
      const event = await this.lockEvent(tx, orgId, eventId);
      if (!event) {
        return { ok: false, reason: "not-found" };
      }
      if (event.cancelledAt !== null) {
        return { ok: false, reason: "cancelled" };
      }
      // Starting at now already counts as started
      if (event.startsAt <= now) {
        return { ok: false, reason: "started" };
      }
      // Then the Spot Request
      const existing = await tx.spotRequest.findUnique({
        where: { eventId_userId: { eventId, userId: athleteId } },
        select: { status: true },
      });
      if (existing === null) {
        return { ok: false, reason: "no-request" };
      }
      // Already rejected: a double click, or another Manager with the same decision.
      // Nothing is written, so removedAt keeps the moment they left
      if (existing.status === "rejected") {
        return { ok: true, changed: false };
      }
      // Only an approved request is expelled: a pending one would be a rejection,
      // and a withdrawn one already left by the Athlete's own decision
      if (existing.status !== "approved") {
        return { ok: false, reason: "status-changed" };
      }
      await tx.spotRequest.update({
        where: { eventId_userId: { eventId, userId: athleteId } },
        data: { status: "rejected" },
      });
      // As when withdrawing: the row stays, they read the history but no longer
      // write. updateMany: with no row it is not an error, the result is the same
      await tx.conversationParticipant.updateMany({
        where: { userId: athleteId, conversation: { eventId } },
        data: { removedAt: now },
      });
      // One attendee less, after the writes and in the same transaction, as in approveSpot
      await this.deps.publishEventAttendees(tx, orgId, eventId);
      // Known limit (#238): the same deadlock as in rejectSpot. Neither write above
      // changes a user_id, so notify takes the first lock on the Athlete's users row
      await this.deps.notify(tx, {
        userId: athleteId,
        type: EVENT_SPOT_EXPELLED,
        payload: { orgId, eventId },
      });
      return { ok: true, changed: true };
    });
  }

  async listEvents(
    orgId: string,
    viewerId: string,
    range: { from: Date; to: Date },
  ): Promise<EventMemberView[]> {
    const events = await this.db.event.findMany({
      // gte: >= from, lt: < to. Cancelled ones too: no filter on cancelledAt
      where: { orgId, startsAt: { gte: range.from, lt: range.to } },
      orderBy: { startsAt: "asc" },
      select: memberSelect(viewerId),
    });
    // One query for the whole list: the counts come in the same SELECT
    return events.map(toMemberView);
  }

  async getEventForMember(
    orgId: string,
    eventId: string,
    viewerId: string,
  ): Promise<EventMemberView | null> {
    // findFirst and not findUnique: the where also has orgId, which is not unique.
    // Another club's Event is treated as one that does not exist
    const event = await this.db.event.findFirst({
      where: { id: eventId, orgId },
      select: memberSelect(viewerId),
    });
    if (!event) {
      return null;
    }
    return toMemberView(event);
  }

  async getEventForManager(orgId: string, eventId: string): Promise<EventManagerView | null> {
    const event = await this.db.event.findFirst({
      where: { id: eventId, orgId },
      select: {
        ...EVENT_FIELDS,
        // Every Spot Request, oldest first, with the nick through the user relation
        spotRequests: {
          orderBy: { createdAt: "asc" },
          select: { userId: true, status: true, createdAt: true, user: { select: { nick: true } } },
        },
      },
    });
    if (!event) {
      return null;
    }
    const { _count, spotRequests, ...fields } = event;
    return {
      ...fields,
      approvedCount: _count.spotRequests,
      // map: a new array with one element per row, like a for loop that fills it
      spotRequests: spotRequests.map((request) => ({
        athleteId: request.userId,
        // nick is optional in users: an empty one, as in the rest of the app
        nick: request.user.nick ?? "",
        status: request.status,
        createdAt: request.createdAt,
      })),
    };
  }

  async findEventOrg(eventId: string): Promise<{ id: string; orgId: string } | null> {
    // findUnique: the where has only the primary key. Already { id, orgId } or null
    return this.db.event.findUnique({
      where: { id: eventId },
      select: { id: true, orgId: true },
    });
  }
}

// The one the Server Actions use: Prisma and the real dependencies, as in the constructor
export const eventRepository: EventRepository = new PrismaEventRepository();

// A Session the /events form can link a new Event to. groupName: null when its Group was deleted
export type TemplateSessionRow = {
  id: string;
  scheduledAt: Date;
  sessionType: SessionType;
  groupName: string | null;
};

// The options of the Event form (#349, #350): the club's linkable Sessions from `from` on, by date.
// Outside the EventRepository interface: only the pages read it, so the in-memory one does not
// need it. The filter is linkableSessions, already checked by the invalid-session contract tests.
// includeId: the Session of the Event being edited, listed even if it is before `from`
export async function listTemplateSessions(
  orgId: string,
  from: Date,
  includeId?: string,
): Promise<TemplateSessionRow[]> {
  const when: Prisma.TrainingSessionWhereInput[] = [{ scheduledAt: { gte: from } }];
  // Only with includeId. Prisma drops an undefined field, and in Prisma 7.10 the empty {} left
  // inside an OR matches nothing (checked by hand): the if does not depend on that rule
  if (includeId !== undefined) {
    when.push({ id: includeId });
  }
  // One query with OR: a row that matches both comes once, and in its date order
  const sessions = await prisma.trainingSession.findMany({
    where: { ...linkableSessions(orgId), OR: when },
    orderBy: { scheduledAt: "asc" },
    select: { id: true, scheduledAt: true, sessionType: true, group: { select: { name: true } } },
  });
  // Rest: session is the row without group
  return sessions.map(({ group, ...session }) => ({ ...session, groupName: group?.name ?? null }));
}
