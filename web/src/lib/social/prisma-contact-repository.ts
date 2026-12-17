import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type {
  ChangePendingContactResult,
  CreatePendingContactResult,
  ContactRepository,
  DeleteContactResult,
} from "@/lib/social/contact-repository";
import { orderedPair } from "@/lib/social/contact-pair";

// ContactRepository on Postgres. Runs the same contract as the in-memory one
// (tests/support/contact-repository-contract.ts)
export class PrismaContactRepository implements ContactRepository {
  // Only PrismaClient (like the training repository): createPending opens its own
  // transaction, and a transaction client has no $transaction
  constructor(private readonly db: PrismaClient = prisma) {}

  async isInAnyClub(userId: string): Promise<boolean> {
    const membership = await this.db.membership.findFirst({
      where: { userId },
      select: { userId: true },
    });
    return membership !== null;
  }

  async shareAGroup(u1: string, u2: string): Promise<boolean> {
    const shared = await this.db.groupMember.findFirst({
      where: { userId: u1, group: { members: { some: { userId: u2 } } } },
      select: { groupId: true },
    });
    return shared !== null;
  }

  async createPending(
    requesterId: string,
    targetId: string,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<CreatePendingContactResult> {
    const { userA, userB } = orderedPair(requesterId, targetId);
    try {
      await this.db.$transaction(async (tx) => {
        await tx.contact.create({
          data: { userA, userB, status: "pending", requestedBy: requesterId.toLowerCase() },
        });
        // Inside the transaction: if it throws, the row is rolled back
        await afterWrite?.(tx);
      });
    } catch (error) {
      // The primary key (userA, userB) already exists: same, crossed or accepted request
      if (isUniqueViolation(error)) {
        return { ok: false, reason: "already-exists" };
      }
      throw error;
    }
    return { ok: true };
  }

  // One conditional UPDATE: two accepts at once cannot both see the row pending
  // (Postgres locks it, the second one re-reads it as accepted and updates 0 rows).
  // So only one transaction reaches openDm: a double click makes one DM (row 20 of #238)
  // Known limit (#238): locks contacts, then (through the inserts of the DM and of
  // notify) the users rows of both; deleteLockedAccount locks users, then contacts
  // (cascade). If one of the two deletes their account at the same instant, Postgres
  // aborts one transaction with a deadlock error (40P01): no data is lost, and
  // retrying gives the right answer
  async acceptPending(
    requesterId: string,
    targetId: string,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<ChangePendingContactResult> {
    const { userA, userB } = orderedPair(requesterId, targetId);
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.contact.updateMany({
        where: { userA, userB, status: "pending", requestedBy: requesterId.toLowerCase() },
        data: { status: "accepted" },
      });
      if (count === 0) {
        return { ok: false, reason: "not-found" } as const;
      }
      await openDm(tx, userA, userB);
      await afterWrite?.(tx);
      return { ok: true } as const;
    });
  }

  async deletePending(requesterId: string, targetId: string): Promise<ChangePendingContactResult> {
    const { userA, userB } = orderedPair(requesterId, targetId);
    const { count } = await this.db.contact.deleteMany({
      where: { userA, userB, status: "pending", requestedBy: requesterId.toLowerCase() },
    });
    if (count === 0) {
      return { ok: false, reason: "not-found" };
    }
    return { ok: true };
  }

  // Known limit (#238): locks contacts, then the DM's conversation_participants;
  // deleteLockedAccount locks conversations and users, then reaches both tables through
  // the cascade. If one of the two deletes their account at the same instant, Postgres
  // may abort one transaction with a deadlock error (40P01): no data is lost, and
  // retrying gives the right answer
  async deleteAccepted(u1: string, u2: string): Promise<DeleteContactResult> {
    const { userA, userB } = orderedPair(u1, u2);
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.contact.deleteMany({ where: { userA, userB, status: "accepted" } });
      if (count === 0) {
        return { ok: false, reason: "not-found" } as const;
      }
      // Their DM: a "dm" conversation where both are participants. Messages stay
      // (history is readable); removedAt stops new ones (#155)
      await tx.conversationParticipant.updateMany({
        where: {
          userId: { in: [userA, userB] },
          removedAt: null,
          conversation: {
            kind: "dm",
            AND: [{ participants: { some: { userId: userA } } }, { participants: { some: { userId: userB } } }],
          },
        },
        data: { removedAt: new Date() },
      });
      return { ok: true } as const;
    });
  }
}

// Their DM, inside the accept transaction: the old one comes back with its history
// (removedAt cleared on both), or a new one is made (#155)
async function openDm(tx: Prisma.TransactionClient, userA: string, userB: string): Promise<void> {
  const existing = await tx.conversation.findFirst({
    where: {
      kind: "dm",
      AND: [{ participants: { some: { userId: userA } } }, { participants: { some: { userId: userB } } }],
    },
    select: { id: true },
  });
  if (existing === null) {
    await tx.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: userA }, { userId: userB }] } },
    });
    return;
  }
  await tx.conversationParticipant.updateMany({
    where: { conversationId: existing.id },
    data: { removedAt: null },
  });
}

// Prisma errors carry a `code`; checked structurally, like user-repository.ts does
function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "P2002";
}
