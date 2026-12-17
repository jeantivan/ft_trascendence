import { describe, expect, it } from "vitest";
import type { ContactRepository } from "@/lib/social/contact-repository";

// What each implementation gives the contract to prepare the data of a test
export type ContactFixture = {
  repo: ContactRepository;
  // A user with no club and no Group
  addUser: () => Promise<string>;
  createClub: () => Promise<string>;
  joinClub: (orgId: string, userId: string) => Promise<void>;
  createGroup: (orgId: string) => Promise<string>;
  joinGroup: (groupId: string, userId: string) => Promise<void>;
  // The repository has no read method yet (#157): the tests read the row this way
  findContact: (u1: string, u2: string) => Promise<ContactRow | null>;
  addAcceptedContact: (requesterId: string, targetId: string) => Promise<void>;
  // A kind "dm" Conversation with both as participants, made by the test itself
  createDm: (u1: string, u2: string) => Promise<string>;
  // removedAt of each participant of the conversation
  dmRemovedAt: (conversationId: string) => Promise<(Date | null)[]>;
  // Ids of the kind "dm" conversations where both are participants (one pair, one DM: #155)
  findDms: (u1: string, u2: string) => Promise<string[]>;
};

export type ContactRow = {
  userA: string;
  userB: string;
  status: "pending" | "accepted";
  requestedBy: string;
};

// Two users who share a Group, so createPending has a valid pair to work with
async function twoGroupMates(fixture: ContactFixture): Promise<[string, string]> {
  const groupId = await fixture.createGroup(await fixture.createClub());
  const u1 = await fixture.addUser();
  const u2 = await fixture.addUser();
  await fixture.joinGroup(groupId, u1);
  await fixture.joinGroup(groupId, u2);
  return [u1, u2];
}

export function runContactRepositoryContract(name: string, createFixture: () => ContactFixture) {
  describe(`ContactRepository contract: ${name}`, () => {
    it("isInAnyClub is true for a member of a club", async () => {
      const { repo, addUser, createClub, joinClub } = createFixture();
      const userId = await addUser();
      await joinClub(await createClub(), userId);

      await expect(repo.isInAnyClub(userId)).resolves.toBe(true);
    });

    it("isInAnyClub is false for a user with no club", async () => {
      const { repo, addUser } = createFixture();
      const userId = await addUser();

      await expect(repo.isInAnyClub(userId)).resolves.toBe(false);
    });

    it("shareAGroup is true when both are in the same Group", async () => {
      const { repo, addUser, createClub, createGroup, joinGroup } = createFixture();
      const groupId = await createGroup(await createClub());
      const u1 = await addUser();
      const u2 = await addUser();
      await joinGroup(groupId, u1);
      await joinGroup(groupId, u2);

      await expect(repo.shareAGroup(u1, u2)).resolves.toBe(true);
    });

    it("shareAGroup is false in the same club but different Groups", async () => {
      const { repo, addUser, createClub, joinClub, createGroup, joinGroup } = createFixture();
      const orgId = await createClub();
      const u1 = await addUser();
      const u2 = await addUser();
      await joinClub(orgId, u1);
      await joinClub(orgId, u2);
      await joinGroup(await createGroup(orgId), u1);
      await joinGroup(await createGroup(orgId), u2);

      await expect(repo.shareAGroup(u1, u2)).resolves.toBe(false);
    });

    it("createPending stores one pending row, pair ordered, with who asked", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      const [low, high] = [requester, target].sort();

      await expect(fixture.repo.createPending(requester, target)).resolves.toEqual({ ok: true });
      await expect(fixture.findContact(requester, target)).resolves.toEqual({
        userA: low,
        userB: high,
        status: "pending",
        requestedBy: requester,
      });
    });

    it("createPending twice is already-exists", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(fixture.repo.createPending(requester, target)).resolves.toEqual({
        ok: false,
        reason: "already-exists",
      });
    });

    it("asking back someone who already asked is already-exists and keeps the first request", async () => {
      const fixture = createFixture();
      const [first, second] = await twoGroupMates(fixture);
      await fixture.repo.createPending(first, second);

      await expect(fixture.repo.createPending(second, first)).resolves.toEqual({
        ok: false,
        reason: "already-exists",
      });
      const row = await fixture.findContact(first, second);
      expect(row?.requestedBy).toBe(first);
    });

    it("createPending between Contacts is already-exists and keeps them accepted", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);
      await fixture.addAcceptedContact(u1, u2);

      await expect(fixture.repo.createPending(u1, u2)).resolves.toEqual({
        ok: false,
        reason: "already-exists",
      });
      const row = await fixture.findContact(u1, u2);
      expect(row?.status).toBe("accepted");
    });

    it("createPending runs afterWrite once", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      let calls = 0;

      await fixture.repo.createPending(requester, target, async () => {
        calls++;
      });
      expect(calls).toBe(1);
    });

    it("a failing afterWrite rolls the row back", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);

      await expect(
        fixture.repo.createPending(requester, target, async () => {
          throw new Error("notify failed");
        }),
      ).rejects.toThrow("notify failed");
      await expect(fixture.findContact(requester, target)).resolves.toBeNull();
    });

    it("acceptPending turns the request accepted and keeps who asked", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(fixture.repo.acceptPending(requester, target)).resolves.toEqual({ ok: true });
      const row = await fixture.findContact(requester, target);
      expect(row?.status).toBe("accepted");
      expect(row?.requestedBy).toBe(requester);
    });

    it("the requester cannot accept their own request", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      // Swapped: as if target had asked requester
      await expect(fixture.repo.acceptPending(target, requester)).resolves.toEqual({
        ok: false,
        reason: "not-found",
      });
      const row = await fixture.findContact(requester, target);
      expect(row?.status).toBe("pending");
    });

    it("acceptPending twice is not-found and runs afterWrite only once", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);
      let calls = 0;
      const countCall = async () => {
        calls++;
      };

      await fixture.repo.acceptPending(requester, target, countCall);
      await expect(fixture.repo.acceptPending(requester, target, countCall)).resolves.toEqual({
        ok: false,
        reason: "not-found",
      });
      expect(calls).toBe(1);
    });

    it("acceptPending with no request is not-found", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);

      await expect(fixture.repo.acceptPending(u1, u2)).resolves.toEqual({ ok: false, reason: "not-found" });
    });

    it("a failing afterWrite leaves the request pending", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(
        fixture.repo.acceptPending(requester, target, async () => {
          throw new Error("notify failed");
        }),
      ).rejects.toThrow("notify failed");
      const row = await fixture.findContact(requester, target);
      expect(row?.status).toBe("pending");
    });

    it("acceptPending opens their DM, both able to write", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await fixture.repo.acceptPending(requester, target);

      const dms = await fixture.findDms(requester, target);
      expect(dms).toHaveLength(1);
      await expect(fixture.dmRemovedAt(dms[0])).resolves.toEqual([null, null]);
    });

    // Row 20 of #238: a double click cannot make two DMs
    it("acceptPending twice still leaves one DM", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await fixture.repo.acceptPending(requester, target);
      await fixture.repo.acceptPending(requester, target);

      await expect(fixture.findDms(requester, target)).resolves.toHaveLength(1);
    });

    it("a failing afterWrite opens no DM", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(
        fixture.repo.acceptPending(requester, target, async () => {
          throw new Error("notify failed");
        }),
      ).rejects.toThrow("notify failed");
      await expect(fixture.findDms(requester, target)).resolves.toEqual([]);
    });

    // Contacts again after a delete: the old DM comes back with its history (#155)
    it("accepting again after deleteAccepted reopens the same DM", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);
      await fixture.repo.acceptPending(requester, target);
      const [firstDm] = await fixture.findDms(requester, target);
      await fixture.repo.deleteAccepted(requester, target);

      await fixture.repo.createPending(target, requester);
      await fixture.repo.acceptPending(target, requester);

      await expect(fixture.findDms(requester, target)).resolves.toEqual([firstDm]);
      await expect(fixture.dmRemovedAt(firstDm)).resolves.toEqual([null, null]);
    });

    it("deletePending removes the request", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(fixture.repo.deletePending(requester, target)).resolves.toEqual({ ok: true });
      await expect(fixture.findContact(requester, target)).resolves.toBeNull();
    });

    it("deletePending with the pair swapped is not-found and keeps the request", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(fixture.repo.deletePending(target, requester)).resolves.toEqual({
        ok: false,
        reason: "not-found",
      });
      await expect(fixture.findContact(requester, target)).resolves.not.toBeNull();
    });

    it("deletePending does not delete an accepted Contact", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);
      await fixture.addAcceptedContact(u1, u2);

      await expect(fixture.repo.deletePending(u1, u2)).resolves.toEqual({ ok: false, reason: "not-found" });
      const row = await fixture.findContact(u1, u2);
      expect(row?.status).toBe("accepted");
    });

    it("deleteAccepted removes the Contact, whichever of the two asks", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);
      const [u3, u4] = await twoGroupMates(fixture);
      await fixture.addAcceptedContact(u1, u2);
      await fixture.addAcceptedContact(u3, u4);

      // The one who was asked deletes it, and the one who asked: both may
      await expect(fixture.repo.deleteAccepted(u2, u1)).resolves.toEqual({ ok: true });
      await expect(fixture.repo.deleteAccepted(u3, u4)).resolves.toEqual({ ok: true });
      await expect(fixture.findContact(u1, u2)).resolves.toBeNull();
      await expect(fixture.findContact(u3, u4)).resolves.toBeNull();
    });

    it("deleteAccepted sets removedAt on both participants of their DM", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);
      await fixture.addAcceptedContact(u1, u2);
      const dmId = await fixture.createDm(u1, u2);

      await fixture.repo.deleteAccepted(u1, u2);

      const removed = await fixture.dmRemovedAt(dmId);
      expect(removed).toHaveLength(2);
      expect(removed.every((date) => date instanceof Date)).toBe(true);
    });

    it("deleteAccepted does not touch the DM of another pair", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);
      const u3 = await fixture.addUser();
      await fixture.addAcceptedContact(u1, u2);
      await fixture.addAcceptedContact(u1, u3);
      const otherDm = await fixture.createDm(u1, u3);

      await fixture.repo.deleteAccepted(u1, u2);

      await expect(fixture.dmRemovedAt(otherDm)).resolves.toEqual([null, null]);
    });

    it("deleteAccepted on a pending request is not-found and keeps it", async () => {
      const fixture = createFixture();
      const [requester, target] = await twoGroupMates(fixture);
      await fixture.repo.createPending(requester, target);

      await expect(fixture.repo.deleteAccepted(target, requester)).resolves.toEqual({
        ok: false,
        reason: "not-found",
      });
      await expect(fixture.findContact(requester, target)).resolves.not.toBeNull();
    });

    it("deleteAccepted with no Contact is not-found", async () => {
      const fixture = createFixture();
      const [u1, u2] = await twoGroupMates(fixture);

      await expect(fixture.repo.deleteAccepted(u1, u2)).resolves.toEqual({ ok: false, reason: "not-found" });
    });
  });
}
