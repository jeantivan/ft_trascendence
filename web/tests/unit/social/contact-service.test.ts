import { describe, expect, it } from "vitest";
import { CONTACT_REQUEST_ACCEPTED, CONTACT_REQUEST_CREATED } from "@/lib/notifications/catalog";
import type { NotifyInput } from "@/lib/notifications/notify";
import { ContactService } from "@/lib/social/contact-service";
import {
  ContactAlreadyExistsError,
  ContactForbiddenError,
  ContactNotFoundError,
} from "@/lib/social/errors";
import { InMemoryContactRepository } from "../../support/in-memory-contact-repository";

// Fixed ids: the in-memory repository needs no real users
const CLUB = "11111111-1111-4111-8111-111111111111";
const GROUP = "22222222-2222-4222-8222-222222222222";
const ME = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

// Two members of the same club and Group, and a service whose notify only
// writes down each call instead of saving a notification
function setup() {
  const repo = new InMemoryContactRepository();
  repo.joinClub(CLUB, ME);
  repo.joinClub(CLUB, OTHER);
  repo.joinGroup(GROUP, ME);
  repo.joinGroup(GROUP, OTHER);
  const sent: NotifyInput[] = [];
  const service = new ContactService(repo, async (_tx, input) => {
    sent.push(input);
  });
  return { repo, service, sent };
}

describe("ContactService.request", () => {
  it("creates a pending Contact and notifies the other user with only the requester's id", async () => {
    const { repo, service, sent } = setup();

    await service.request(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "pending", requestedBy: ME });
    expect(sent).toEqual([
      { userId: OTHER, type: CONTACT_REQUEST_CREATED, payload: { requesterId: ME } },
    ]);
  });

  it("a user in no club gets ContactForbiddenError (403) and nothing is saved", async () => {
    const repo = new InMemoryContactRepository();
    const sent: NotifyInput[] = [];
    const service = new ContactService(repo, async (_tx, input) => {
      sent.push(input);
    });

    await expect(service.request(ME, OTHER)).rejects.toBeInstanceOf(ContactForbiddenError);
    expect(repo.findContact(ME, OTHER)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("two users without a shared Group get ContactNotFoundError (404)", async () => {
    const { repo, service, sent } = setup();
    const stranger = "55555555-5555-4555-8555-555555555555";
    repo.joinClub(CLUB, stranger);

    await expect(service.request(ME, stranger)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, stranger)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("asking yourself gets ContactNotFoundError (404)", async () => {
    const { service, sent } = setup();

    await expect(service.request(ME, ME)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(sent).toEqual([]);
  });

  it("a request that already exists, either way or accepted, gets ContactAlreadyExistsError (409)", async () => {
    const { repo, service, sent } = setup();
    await service.request(ME, OTHER);

    // The same request again, and the other user asking back
    await expect(service.request(ME, OTHER)).rejects.toBeInstanceOf(ContactAlreadyExistsError);
    await expect(service.request(OTHER, ME)).rejects.toBeInstanceOf(ContactAlreadyExistsError);
    expect(sent).toHaveLength(1);
    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "pending", requestedBy: ME });
  });

  it("if notify fails, the Contact is not saved", async () => {
    const repo = new InMemoryContactRepository();
    repo.joinClub(CLUB, ME);
    repo.joinClub(CLUB, OTHER);
    repo.joinGroup(GROUP, ME);
    repo.joinGroup(GROUP, OTHER);
    const service = new ContactService(repo, async () => {
      throw new Error("notify failed");
    });

    await expect(service.request(ME, OTHER)).rejects.toThrow("notify failed");
    expect(repo.findContact(ME, OTHER)).toBeNull();
  });
});

describe("ContactService.accept", () => {
  it("the target accepts and the requester is notified with only the accepter's id", async () => {
    const { repo, service, sent } = setup();
    await repo.createPending(OTHER, ME);

    await service.accept(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "accepted", requestedBy: OTHER });
    expect(sent).toEqual([
      { userId: OTHER, type: CONTACT_REQUEST_ACCEPTED, payload: { accepterId: ME } },
    ]);
  });

  it("the requester accepting their own request gets ContactNotFoundError (404)", async () => {
    const { repo, service, sent } = setup();
    await repo.createPending(ME, OTHER);

    await expect(service.accept(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "pending" });
    expect(sent).toEqual([]);
  });

  it("accepting twice gets ContactNotFoundError (404) and notifies once", async () => {
    const { repo, service, sent } = setup();
    await repo.createPending(OTHER, ME);
    await service.accept(ME, OTHER);

    await expect(service.accept(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(sent).toHaveLength(1);
  });

  it("accepting yourself gets ContactNotFoundError (404)", async () => {
    const { service } = setup();

    await expect(service.accept(ME, ME)).rejects.toBeInstanceOf(ContactNotFoundError);
  });

  it("if notify fails, the request stays pending", async () => {
    const repo = new InMemoryContactRepository();
    await repo.createPending(OTHER, ME);
    const service = new ContactService(repo, async () => {
      throw new Error("notify failed");
    });

    await expect(service.accept(ME, OTHER)).rejects.toThrow("notify failed");
    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "pending" });
  });
});

describe("ContactService.reject", () => {
  it("the target rejects: the request is deleted and nobody is notified", async () => {
    const { repo, service, sent } = setup();
    await repo.createPending(OTHER, ME);

    await service.reject(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("the requester cannot reject their own request: ContactNotFoundError (404)", async () => {
    const { repo, service } = setup();
    await repo.createPending(ME, OTHER);

    await expect(service.reject(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, OTHER)).not.toBeNull();
  });
});

describe("ContactService.cancel", () => {
  it("the requester cancels: the request is deleted and nobody is notified", async () => {
    const { repo, service, sent } = setup();
    await repo.createPending(ME, OTHER);

    await service.cancel(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("the target cannot cancel a request they received: ContactNotFoundError (404)", async () => {
    const { repo, service } = setup();
    await repo.createPending(OTHER, ME);

    await expect(service.cancel(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, OTHER)).not.toBeNull();
  });

  it("cancelling an accepted Contact gets ContactNotFoundError (404) and keeps it", async () => {
    const { repo, service } = setup();
    repo.addAcceptedContact(ME, OTHER);

    await expect(service.cancel(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "accepted" });
  });
});

describe("ContactService.remove", () => {
  it("either Contact deletes it, the DM is cut and nobody is notified", async () => {
    const { repo, service, sent } = setup();
    repo.addAcceptedContact(OTHER, ME);
    const dmId = repo.createDm(ME, OTHER);

    await service.remove(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toBeNull();
    expect(repo.dmRemovedAt(dmId).every((date) => date instanceof Date)).toBe(true);
    expect(sent).toEqual([]);
  });

  it("a user in no club still deletes an accepted Contact (#2)", async () => {
    const repo = new InMemoryContactRepository();
    repo.addAcceptedContact(ME, OTHER);
    const service = new ContactService(repo, async () => {});

    await service.remove(ME, OTHER);

    expect(repo.findContact(ME, OTHER)).toBeNull();
  });

  it("a pending request is not deleted here: ContactNotFoundError (404)", async () => {
    const { repo, service } = setup();
    await repo.createPending(ME, OTHER);

    await expect(service.remove(ME, OTHER)).rejects.toBeInstanceOf(ContactNotFoundError);
    expect(repo.findContact(ME, OTHER)).toMatchObject({ status: "pending" });
  });

  it("deleting yourself gets ContactNotFoundError (404)", async () => {
    const { service } = setup();

    await expect(service.remove(ME, ME)).rejects.toBeInstanceOf(ContactNotFoundError);
  });
});
