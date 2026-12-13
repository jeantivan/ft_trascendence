import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { CreatePendingContactResult, ContactRepository } from "@/lib/social/contact-repository";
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
}

// Prisma errors carry a `code`; checked structurally, like user-repository.ts does
function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "P2002";
}
