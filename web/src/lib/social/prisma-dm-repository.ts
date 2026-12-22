import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { DM_MESSAGE_RECEIVED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { prisma } from "@/lib/prisma";
import { DM_MESSAGE_CREATED_CHANNEL } from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";
import { normalizeId } from "@/lib/org/schemas";
import { orderedPair } from "@/lib/social/contact-pair";
import { dmAccess } from "@/lib/social/dm-access";
import type { DmRepository, PostDmResult, ReadDmResult } from "@/lib/social/dm-repository";

// DmRepository on Postgres. Runs the same contract as the in-memory one
// (tests/support/dm-repository-contract.ts)
export class PrismaDmRepository implements DmRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  async listMessages(conversationId: string, userId: string, afterId: bigint | null): Promise<ReadDmResult> {
    // Postgres keeps uuids in lower case; the comparisons below are in JavaScript
    const me = normalizeId(userId);
    // Only kind "dm": an Event chat id is not-found here (its own rules are club ones)
    const conversation = await this.db.conversation.findFirst({
      where: { id: conversationId, kind: "dm" },
      select: { participants: { select: { userId: true, removedAt: true } } },
    });
    if (conversation === null) {
      return { ok: false, reason: "not-found" };
    }
    const participant = conversation.participants.find((p) => p.userId === me) ?? null;
    // No other row: the other deleted their account, and the Contact went with it
    const other = conversation.participants.find((p) => p.userId !== me);
    let contactAccepted = false;
    if (other !== undefined) {
      const contact = await this.db.contact.findUnique({
        where: { userA_userB: orderedPair(me, other.userId) },
        select: { status: true },
      });
      contactAccepted = contact?.status === "accepted";
    }
    const access = dmAccess({ participant, contactAccepted });
    if (access === "none") {
      return { ok: false, reason: "not-found" };
    }
    const rows = await this.db.message.findMany({
      where: { conversationId, ...(afterId === null ? {} : { id: { gt: afterId } }) },
      orderBy: { id: "asc" },
      select: { id: true, authorId: true, body: true, createdAt: true, deletedAt: true, author: { select: { nick: true, image: true } } },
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
  }

  // Lock order, as ADR 0004: users, then contacts. Both users FOR KEY SHARE in one
  // statement: deleting either account (FOR UPDATE on users, then contacts by the
  // cascade) finishes before or waits, and the notice to the other later needs their
  // row too. Then the Contact FOR NO KEY UPDATE: deleting it (deleteAccepted) finishes
  // before, and we see read-only, or waits until the message is in (row 21 of #238).
  // It also conflicts with itself, so two posts to the same DM go one at a time and
  // ids commit in order: a tab that asked ?after=<id> never skips an earlier one that
  // committed later (row 15). Like lockEventForPost in the Event chat
  async postMessage(conversationId: string, authorId: string, body: string, now: Date): Promise<PostDmResult> {
    const me = normalizeId(authorId);
    return this.db.$transaction(async (tx): Promise<PostDmResult> => {
      const before = await tx.conversation.findFirst({
        where: { id: conversationId, kind: "dm", participants: { some: { userId: me } } },
        select: { participants: { select: { userId: true } } },
      });
      if (before === null) {
        return { ok: false, reason: "not-found" };
      }
      const userIds = before.participants.map((p) => p.userId);
      const users = await tx.$queryRaw<{ id: string; blockedAt: Date | null }[]>`
        SELECT id, blocked_at AS "blockedAt" FROM users WHERE id = ANY(${userIds}::uuid[]) ORDER BY id FOR KEY SHARE`;
      // Blocking an account (#102) locks its row FOR UPDATE, so a block made after
      // requireAuth has committed by now: the author no longer posts, as in the Event
      // chat. A deleted author has no row left
      const author = users.find((user) => user.id === me);
      if (author === undefined || author.blockedAt !== null) {
        return { ok: false, reason: "not-found" };
      }
      // Read again under the locks: what a Contact deleted meanwhile left behind
      const participant = await tx.conversationParticipant.findUnique({
        where: { conversationId_userId: { conversationId, userId: me } },
        select: { removedAt: true },
      });
      const otherId = userIds.find((id) => id !== me);
      let contactAccepted = false;
      if (otherId !== undefined) {
        const contact = await lockContactForPost(tx, me, otherId);
        contactAccepted = contact?.status === "accepted";
      }
      const access = dmAccess({ participant, contactAccepted });
      if (access === "none") {
        return { ok: false, reason: "not-found" };
      }
      if (access === "read") {
        return { ok: false, reason: "read-only" };
      }
      const message = await tx.message.create({
        data: { conversationId, authorId: me, body, createdAt: now },
        select: { id: true },
      });
      // Only ids (ADR 0001): each tab asks for the text, and the read checks access
      // again. As strings: JSON has no BigInt
      const ids = { conversationId, messageId: message.id.toString() };
      await publish(tx, DM_MESSAGE_CREATED_CHANNEL, ids);
      // contactAccepted already needs the other, so otherId is set here
      if (otherId !== undefined) {
        await notify(tx, { userId: otherId, type: DM_MESSAGE_RECEIVED, payload: ids });
      }
      return { ok: true, messageId: message.id };
    });
  }
}

// The lock every post takes on the pair's Contact (see postMessage). Exported so the
// tests hold the very same lock a post takes
export async function lockContactForPost(
  tx: Prisma.TransactionClient,
  u1: string,
  u2: string,
): Promise<{ status: string } | undefined> {
  const { userA, userB } = orderedPair(u1, u2);
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM contacts WHERE user_a = ${userA}::uuid AND user_b = ${userB}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}

export const dmRepository: DmRepository = new PrismaDmRepository();
