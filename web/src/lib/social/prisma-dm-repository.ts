import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeId } from "@/lib/org/schemas";
import { orderedPair } from "@/lib/social/contact-pair";
import { dmAccess } from "@/lib/social/dm-access";
import type { DmRepository, ReadDmResult } from "@/lib/social/dm-repository";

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
}

export const dmRepository: DmRepository = new PrismaDmRepository();
