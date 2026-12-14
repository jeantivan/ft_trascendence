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
  });
}
