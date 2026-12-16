import type { Prisma } from "@/generated/prisma/client";

// Also when the other user had already asked, or they are already Contacts
export type CreatePendingContactResult =
  | { ok: true }
  | { ok: false; reason: "already-exists" };

// not-found: no pending request from requesterId to targetId (never existed,
// already answered, or the caller is not the right side of it)
export type ChangePendingContactResult =
  | { ok: true }
  | { ok: false; reason: "not-found" };

// not-found: the two are not accepted Contacts (a pending request is not deleted here)
export type DeleteContactResult =
  | { ok: true }
  | { ok: false; reason: "not-found" };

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
  // pending -> accepted, only if requesterId asked targetId. afterWrite as in createPending.
  // In the same transaction it opens their DM: the old one comes back with its history
  // (removedAt cleared), or a new one is made. One DM per pair (#155)
  acceptPending(
    requesterId: string,
    targetId: string,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<ChangePendingContactResult>;
  // Deletes the pending request from requesterId to targetId (reject and cancel)
  deletePending(requesterId: string, targetId: string): Promise<ChangePendingContactResult>;
  // Deletes an accepted Contact, either side. In the same transaction, their DM (if
  // any) gets removedAt on both participants: history stays readable, no new messages
  deleteAccepted(u1: string, u2: string): Promise<DeleteContactResult>;
}
