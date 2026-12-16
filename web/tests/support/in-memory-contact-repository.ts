import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { normalizeId } from "@/lib/org/schemas";
import { orderedPair } from "@/lib/social/contact-pair";
import type {
  ChangePendingContactResult,
  CreatePendingContactResult,
  ContactRepository,
  DeleteContactResult,
} from "@/lib/social/contact-repository";
import type { ContactRow } from "./contact-repository-contract";
import { IN_MEMORY_TX_TOKEN } from "./in-memory-training-repository";

// ContactRepository for tests, without a database. Same rules as the Prisma one:
// both run the same contract (contact-repository-contract.ts). Ids are lower-cased
// first, as Postgres compares uuids without case
export class InMemoryContactRepository implements ContactRepository {
  // "orgId/userId", like the primary key of memberships
  private memberships = new Set<string>();
  // "groupId/userId", like the primary key of group_members
  private groupMembers = new Set<string>();
  // Contacts by "userA/userB", the pair already ordered
  private contacts = new Map<string, ContactRow>();
  // Rows of conversation_participants, only of kind "dm" conversations
  private dmParticipants: { conversationId: string; userId: string; removedAt: Date | null }[] = [];

  async isInAnyClub(userId: string): Promise<boolean> {
    const id = normalizeId(userId);
    for (const key of this.memberships) {
      if (key.endsWith("/" + id)) {
        return true;
      }
    }
    return false;
  }

  async shareAGroup(u1: string, u2: string): Promise<boolean> {
    const a = normalizeId(u1);
    const b = normalizeId(u2);
    const groupsOfU1 = new Set<string>();
    for (const key of this.groupMembers) {
      const [groupId, userId] = key.split("/");
      if (userId === a) {
        groupsOfU1.add(groupId);
      }
    }
    for (const key of this.groupMembers) {
      const [groupId, userId] = key.split("/");
      if (userId === b && groupsOfU1.has(groupId)) {
        return true;
      }
    }
    return false;
  }

  async createPending(requesterId: string,
    targetId: string,
  afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<CreatePendingContactResult> {
    const { userA, userB } = orderedPair(requesterId, targetId);
    const key = `${userA}/${userB}`;
    if (this.contacts.has(key)) {
      return { ok: false, reason: "already-exists" };
    }
    this.contacts.set( key, {
      userA,
      userB,
      status: "pending",
      requestedBy: normalizeId(requesterId),
    });
    try {
      await afterWrite?.(IN_MEMORY_TX_TOKEN);
    } catch (error) {
      this.contacts.delete(key);
      throw error;
    }
    return { ok: true };
  }

  async acceptPending(
    requesterId: string,
    targetId: string,
    afterWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<ChangePendingContactResult> {
    const row = this.findPending(requesterId, targetId);
    if (row === null) {
      return { ok: false, reason: "not-found" };
    }
    row.status = "accepted";
    try {
      await afterWrite?.(IN_MEMORY_TX_TOKEN);
    } catch (error) {
      row.status = "pending";
      throw error;
    }
    // After afterWrite, so a failure has no DM to undo. Same result as the Prisma
    // version, where the transaction undoes both
    this.openDm(row.userA, row.userB);
    return { ok: true };
  }

  // Their DM: the old one comes back (history kept), or a new one is made (#155)
  private openDm(userA: string, userB: string): void {
    const existing = this.findDms(userA, userB);
    if (existing.length === 0) {
      this.createDm(userA, userB);
      return;
    }
    for (const p of this.dmParticipants) {
      if (p.conversationId === existing[0]) {
        p.removedAt = null;
      }
    }
  }

  async deletePending(requesterId: string, targetId: string): Promise<ChangePendingContactResult> {
    const row = this.findPending(requesterId, targetId);
    if (row === null) {
      return { ok: false, reason: "not-found" };
    }
    this.contacts.delete(`${row.userA}/${row.userB}`);
    return { ok: true };
  }

  async deleteAccepted(u1: string, u2: string): Promise<DeleteContactResult> {
    const row = this.findContact(u1, u2);
    if (row === null || row.status !== "accepted") {
      return { ok: false, reason: "not-found" };
    }
    this.contacts.delete(`${row.userA}/${row.userB}`);
    // Their DM: the conversations where both users are participants
    const conversationsOfA = new Set<string>();
    for (const p of this.dmParticipants) {
      if (p.userId === row.userA) {
        conversationsOfA.add(p.conversationId);
      }
    }
    const shared = new Set<string>();
    for (const p of this.dmParticipants) {
      if (p.userId === row.userB && conversationsOfA.has(p.conversationId)) {
        shared.add(p.conversationId);
      }
    }
    const now = new Date();
    for (const p of this.dmParticipants) {
      if (shared.has(p.conversationId) && p.removedAt === null) {
        p.removedAt = now;
      }
    }
    return { ok: true };
  }

  // Like the WHERE of the Prisma version: the pair, still pending, asked by requesterId
  private findPending(requesterId: string, targetId: string): ContactRow | null {
    const row = this.findContact(requesterId, targetId);
    if (row === null || row.status !== "pending" || row.requestedBy !== normalizeId(requesterId)) {
      return null;
    }
    return row;
  }

  // ----- Only for the tests: what the database would already hold -----

  joinClub(orgId: string, userId: string): void {
    this.memberships.add(`${normalizeId(orgId)}/${normalizeId(userId)}`);
  }

  joinGroup(groupId: string, userId: string): void {
    this.groupMembers.add(`${normalizeId(groupId)}/${normalizeId(userId)}`);
  }

  findContact(u1: string, u2: string): ContactRow | null {
    const { userA, userB } = orderedPair(u1, u2);
    return this.contacts.get(`${userA}/${userB}`) ?? null;
  }

  addAcceptedContact(requesterId: string, targetId: string): void {
    const { userA, userB } = orderedPair(requesterId, targetId);
    this.contacts.set(`${userA}/${userB}`, {
      userA,
      userB,
      status: "accepted",
      requestedBy: normalizeId(requesterId),
    });
  }

  createDm(u1: string, u2: string): string {
    const conversationId = randomUUID();
    for (const userId of [u1, u2]) {
      this.dmParticipants.push({ conversationId, userId: normalizeId(userId), removedAt: null });
    }
    return conversationId;
  }

  dmRemovedAt(conversationId: string): (Date | null)[] {
    const removed: (Date | null)[] = [];
    for (const row of this.dmParticipants) {
      if (row.conversationId === conversationId) {
        removed.push(row.removedAt);
      }
    }
    return removed;
  }

  findDms(u1: string, u2: string): string[] {
    const a = normalizeId(u1);
    const b = normalizeId(u2);
    const conversationsOfA = new Set<string>();
    for (const p of this.dmParticipants) {
      if (p.userId === a) {
        conversationsOfA.add(p.conversationId);
      }
    }
    // A Set, so each conversation is listed once
    const shared = new Set<string>();
    for (const p of this.dmParticipants) {
      if (p.userId === b && conversationsOfA.has(p.conversationId)) {
        shared.add(p.conversationId);
      }
    }
    return Array.from(shared);
  }
}
