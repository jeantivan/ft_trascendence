// The chat of an Event (#337): read, post and delete messages. Who may do what
// is chatAccess (chat-access.ts), the rule agreed in #147.
//
// Unlike the other repositories, this one reads the actor's membership: the rule
// must hold at the moment the message is written (rule 4 of #238), so the facts it
// needs are read inside the same transaction, under lock, and checked right there.
// The Server Actions still check the role first with requireOrgRole.
//
// Lock order, as ADR 0004: users, then events. Posting locks the author's user row
// (FOR SHARE) so leaving the club, a role change or a block, which lock it first,
// either finish before or wait; then the Event (lockEventForPost), so expelling,
// withdrawing, cancelling and other posts either finish before or wait. Inserting
// the message only takes FOR KEY SHARE on its chat (the foreign key). Deleting a
// message locks only the user row: it does not depend on the Event, and locking it
// too could cross with deleting the author's account, which sets both
// messages.author_id and events.created_by to null.

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { publish } from "@/lib/realtime/publish";
import {
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
} from "@/lib/realtime/channels";
import { chatAccess, type ChatAccessFacts } from "./chat-access";

// A message as a reader of the chat sees it. A deleted one keeps its place in the
// order but not its text: only the Admin reads it, through a report (#105)
export type ChatMessage = {
  id: bigint;
  // null: the author deleted the account
  authorId: string | null;
  // null: deleted account, or no nick yet
  authorNick: string | null;
  // null: deleted account, or no avatar uploaded
  authorImage: string | null;
  // null when deleted
  body: string | null;
  createdAt: Date;
  deleted: boolean;
};

export type ReadChatResult =
  | { ok: true; access: "write" | "read"; messages: ChatMessage[] }
  // not-found: no such Event in this club, or the reader is not a member (404,
  // anti-enumeration). forbidden: a member the chat is not open to (403)
  | { ok: false; reason: "not-found" | "forbidden" };

export type PostMessageResult =
  | { ok: true; messageId: bigint }
  | { ok: false; reason: "not-found" | "forbidden" }
  // cancelled: the Event was cancelled. read-only: the Athlete withdrew or was expelled
  | { ok: false; reason: "cancelled" | "read-only" };

export type DeleteMessageResult =
  // changed false: it was already deleted (a double click, or another Manager)
  | { ok: true; changed: boolean }
  | { ok: false; reason: "not-found" | "forbidden" };

export interface EventChatRepository {
  // Oldest first, by id (row 15 of #238). afterId: only the messages after it,
  // what a tab asks for when an event_message_* notice arrives.
  // Known limit: no pagination; the chat of one Event is short
  listMessages(
    orgId: string,
    eventId: string,
    userId: string,
    afterId: bigint | null,
  ): Promise<ReadChatResult>;

  postMessage(
    orgId: string,
    eventId: string,
    authorId: string,
    body: string,
    now: Date,
  ): Promise<PostMessageResult>;

  // Only a Manager of the club; also in a cancelled Event, so offensive content can
  // still be removed. The Admin removes reported messages from the reports panel (#105)
  deleteMessage(
    orgId: string,
    eventId: string,
    actorId: string,
    messageId: bigint,
    now: Date,
  ): Promise<DeleteMessageResult>;
}

type Facts = ChatAccessFacts & { conversationId: string };

// The lock a post takes on its Event, also used by the tests to hold a post open.
// FOR NO KEY UPDATE, as lockEvent: two posts of one Event go one after the other, so
// ids commit in order (row 15 of #238). Ids are given at insert: had two posts run
// at once and the later id committed first, a tab asking ?after=<that id> would skip
// the other message forever. Expelling, withdrawing and cancelling take the same lock
export async function lockEventForPost(
  tx: Prisma.TransactionClient,
  orgId: string,
  eventId: string,
): Promise<{ cancelledAt: Date | null } | undefined> {
  const rows = await tx.$queryRaw<{ cancelledAt: Date | null }[]>`
    SELECT cancelled_at AS "cancelledAt"
    FROM events
    WHERE id = ${eventId}::uuid AND org_id = ${orgId}::uuid
    FOR NO KEY UPDATE`;
  return rows[0];
}

// The production EventChatRepository, on Postgres
export class PrismaEventChatRepository implements EventChatRepository {
  // The client comes in from outside, like the other repositories: a test can pass its own
  constructor(private readonly db: PrismaClient = prisma) {}

  // null: no such Event in this club (or no chat, which createEvent never leaves),
  // or, when it locks the user, a user blocked meanwhile
  private async readFacts(
    tx: Prisma.TransactionClient,
    orgId: string,
    eventId: string,
    userId: string,
    lock: { user: boolean; event: boolean },
  ): Promise<Facts | null> {
    if (lock.user) {
      // Users first (ADR 0004). FOR SHARE: waits for leaving the club, role changes
      // and blocks, which lock this row first, and lets the user's other writes in.
      // A user blocked meanwhile is no longer let in: same answer as a non-member
      const users = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id = ${userId}::uuid AND blocked_at IS NULL FOR SHARE`;
      if (users.length === 0) {
        return null;
      }
    }
    const membership = await tx.membership.findUnique({
      where: { userId_orgId: { userId, orgId } },
      select: { role: true },
    });
    const event = lock.event
      ? await lockEventForPost(tx, orgId, eventId)
      : (await tx.event.findMany({ where: { id: eventId, orgId }, select: { cancelledAt: true } }))[0];
    if (event === undefined) {
      return null;
    }
    // Read after the Event's lock: every change to the chat's rows locks the Event first
    const conversation = await tx.conversation.findUnique({
      where: { eventId },
      select: {
        id: true,
        participants: { where: { userId }, select: { removedAt: true } },
      },
    });
    if (conversation === null) {
      return null;
    }
    return {
      conversationId: conversation.id,
      role: membership?.role ?? null,
      participant: conversation.participants[0] ?? null,
      cancelled: event.cancelledAt !== null,
    };
  }

  async listMessages(
    orgId: string,
    eventId: string,
    userId: string,
    afterId: bigint | null,
  ): Promise<ReadChatResult> {
    return this.db.$transaction(async (tx): Promise<ReadChatResult> => {
      const facts = await this.readFacts(tx, orgId, eventId, userId, { user: false, event: false });
      if (facts === null || facts.role === null) {
        return { ok: false, reason: "not-found" };
      }
      const access = chatAccess(facts);
      if (access === "none") {
        return { ok: false, reason: "forbidden" };
      }
      const rows = await tx.message.findMany({
        where: {
          conversationId: facts.conversationId,
          ...(afterId === null ? {} : { id: { gt: afterId } }),
        },
        orderBy: { id: "asc" },
        select: {
          id: true,
          authorId: true,
          body: true,
          createdAt: true,
          deletedAt: true,
          author: { select: { nick: true, image: true } },
        },
      });
      return {
        ok: true,
        access,
        messages: rows.map((row) => ({
          id: row.id,
          authorId: row.authorId,
          authorNick: row.author?.nick ?? null,
          authorImage: row.author?.image ?? null,
          body: row.deletedAt === null ? row.body : null,
          createdAt: row.createdAt,
          deleted: row.deletedAt !== null,
        })),
      };
    });
  }

  async postMessage(
    orgId: string,
    eventId: string,
    authorId: string,
    body: string,
    now: Date,
  ): Promise<PostMessageResult> {
    return this.db.$transaction(async (tx): Promise<PostMessageResult> => {
      const facts = await this.readFacts(tx, orgId, eventId, authorId, { user: true, event: true });
      if (facts === null || facts.role === null) {
        return { ok: false, reason: "not-found" };
      }
      const access = chatAccess(facts);
      if (access === "none") {
        return { ok: false, reason: "forbidden" };
      }
      if (access === "read") {
        return { ok: false, reason: facts.cancelled ? "cancelled" : "read-only" };
      }
      const message = await tx.message.create({
        data: { conversationId: facts.conversationId, authorId, body, createdAt: now },
        select: { id: true },
      });
      // Only ids (ADR 0001): each tab asks for the text, and the read checks access again
      await publish(tx, EVENT_MESSAGE_CREATED_CHANNEL, {
        orgId,
        eventId,
        messageId: message.id.toString(),
      });
      return { ok: true, messageId: message.id };
    });
  }

  async deleteMessage(
    orgId: string,
    eventId: string,
    actorId: string,
    messageId: bigint,
    now: Date,
  ): Promise<DeleteMessageResult> {
    return this.db.$transaction(async (tx): Promise<DeleteMessageResult> => {
      const facts = await this.readFacts(tx, orgId, eventId, actorId, { user: true, event: false });
      if (facts === null || facts.role === null) {
        return { ok: false, reason: "not-found" };
      }
      if (facts.role !== "manager") {
        return { ok: false, reason: "forbidden" };
      }
      // Conditional update (#238): of two Managers deleting at once, one changes it
      // and the other gets changed false. An earlier deletedAt stays
      const { count } = await tx.message.updateMany({
        where: { id: messageId, conversationId: facts.conversationId, deletedAt: null },
        data: { deletedAt: now },
      });
      if (count === 0) {
        const exists = await tx.message.count({
          where: { id: messageId, conversationId: facts.conversationId },
        });
        return exists === 0 ? { ok: false, reason: "not-found" } : { ok: true, changed: false };
      }
      await publish(tx, EVENT_MESSAGE_DELETED_CHANNEL, {
        orgId,
        eventId,
        messageId: messageId.toString(),
      });
      return { ok: true, changed: true };
    });
  }
}

export const eventChatRepository: EventChatRepository = new PrismaEventChatRepository();
