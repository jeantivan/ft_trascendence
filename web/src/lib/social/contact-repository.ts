import type { Prisma } from "@/generated/prisma/client";

// Also when the other user had already asked, or they are already Contacts
export type CreatePendingContactResult =
  | { ok: true }
  | { ok: false; reason: "already-exists" };

export interface ContactRepository {
  isInAnyClub(userId: string): Promise<boolean>;
  // Both in group_members of the same Group (#154)
  shareAGroup(u1: string, u2: string): Promise<boolean>;
  // afterWrite runs in the same transaction: if it throws, the row is not saved
  createPending(
    requesterId: string,
    targetId: string,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<CreatePendingContactResult>;
}
