import type { Prisma } from "@/generated/prisma/client";
import { CONTACT_REQUEST_ACCEPTED, CONTACT_REQUEST_CREATED } from "@/lib/notifications/catalog";
import type { NotifyInput } from "@/lib/notifications/notify";
import { normalizeId } from "@/lib/org/schemas";
import type { ContactRepository } from "./contact-repository";
import { ContactAlreadyExistsError, ContactForbiddenError, ContactNotFoundError } from "./errors";

// notify() in production; in the tests, a function that writes down each call
export type ContactNotify = (tx: Prisma.TransactionClient, input: NotifyInput) => Promise<unknown>;

// The rules of Contacts (#154): who may ask whom. The repository only stores;
// the Server Action only checks the session and turns errors into HTTP codes
export class ContactService {
  constructor(
    private readonly repo: ContactRepository,
    private readonly notifier: ContactNotify,
  ) {}

  // Known limit (#238): club and Group are read before the write, so leaving
  // the Group in the same instant still lets the request through
  async request(requesterId: string, targetId: string): Promise<void> {
    const from = normalizeId(requesterId);
    const to = normalizeId(targetId);
    if (!(await this.repo.isInAnyClub(from))) {
      throw new ContactForbiddenError();
    }
    // Yourself: the same 404 as a user you cannot see
    if (from === to || !(await this.repo.shareAGroup(from, to))) {
      throw new ContactNotFoundError();
    }
    // The notification goes in the same transaction: if it fails, no request is saved
    const result = await this.repo.createPending(from, to, async (tx) => {
      await this.notifier(tx, {
        userId: to,
        type: CONTACT_REQUEST_CREATED,
        // Ids only (ADR 0001)
        payload: { requesterId: from },
      });
    });
    if (!result.ok) {
      throw new ContactAlreadyExistsError();
    }
  }

  // Only the target accepts: the repository looks for a request asked BY requesterId.
  // No club or Group check: leaving them cancels the pending requests (#150)
  async accept(userId: string, requesterId: string): Promise<void> {
    const me = normalizeId(userId);
    const requester = normalizeId(requesterId);
    if (me === requester) {
      throw new ContactNotFoundError();
    }
    const result = await this.repo.acceptPending(requester, me, async (tx) => {
      await this.notifier(tx, {
        userId: requester,
        type: CONTACT_REQUEST_ACCEPTED,
        payload: { accepterId: me },
      });
    });
    if (!result.ok) {
      throw new ContactNotFoundError();
    }
  }

  // The target says no: the row is deleted, without telling the requester
  async reject(userId: string, requesterId: string): Promise<void> {
    await this.deletePending(requesterId, userId);
  }

  // The requester takes back their own request
  async cancel(userId: string, targetId: string): Promise<void> {
    await this.deletePending(userId, targetId);
  }

  // Either of the two deletes an accepted Contact; it cuts their DM (#2, #6).
  // No club check: a user in no club keeps reading and deleting their Contacts (#2)
  async remove(userId: string, otherId: string): Promise<void> {
    const me = normalizeId(userId);
    const other = normalizeId(otherId);
    if (me === other) {
      throw new ContactNotFoundError();
    }
    const result = await this.repo.deleteAccepted(me, other);
    if (!result.ok) {
      throw new ContactNotFoundError();
    }
  }

  private async deletePending(requesterId: string, targetId: string): Promise<void> {
    const requester = normalizeId(requesterId);
    const target = normalizeId(targetId);
    if (requester === target) {
      throw new ContactNotFoundError();
    }
    const result = await this.repo.deletePending(requester, target);
    if (!result.ok) {
      throw new ContactNotFoundError();
    }
  }
}
