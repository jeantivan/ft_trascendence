import type { Prisma } from "@/generated/prisma/client";
import { CONTACT_REQUEST_CREATED } from "@/lib/notifications/catalog";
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
}
