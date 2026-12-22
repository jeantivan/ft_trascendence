import { describe, expect, it } from "vitest";
import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  NotClubAthleteError,
  NotGroupMemberError,
  type GroupActor,
  type GroupRepository,
} from "@/lib/org/group-repository";
import { OrganizationNotFoundError, UserNotFoundError } from "@/lib/org/club-locks";
import { BlockedAccountError } from "@/lib/org/organization-repository";
import {
  CLUB_GROUP_MEMBER_ADDED,
  CLUB_GROUP_MEMBER_REMOVED,
  GROUP_CREATED,
  GROUP_DELETED,
  GROUP_MEMBER_ADDED,
  GROUP_MEMBER_REMOVED,
  GROUP_UPDATED,
} from "@/lib/notifications/catalog";
import type { NotifyInput } from "@/lib/notifications/notify";

// A valid id that nothing has
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333333";

// The author in the tests that do not look at notifications: no member of any club, so it
// excludes nobody
export const ANY_MANAGER = "44444444-4444-4444-8444-444444444444";
// The same, as the actor of a deleteGroup
export const BY_ANY_MANAGER: GroupActor = { kind: "manager", userId: ANY_MANAGER };

export interface GroupFixture {
  repo: GroupRepository;
  createClub(): Promise<string>;
  // A user that is an Athlete (or Manager) of the club; "none" is a user of no club
  createUser(role: "athlete" | "manager" | "none", orgId?: string): Promise<string>;
  blockUser(userId: string): Promise<void>;
  // The notifications the repository asked to send since the test began, in order
  sent(): NotifyInput[];
}

// The order the database gives these names: by code point, so capitals before lower case and
// accented letters last (not the locale order of localeCompare)
const ORDERED_NAMES = ["A", "B", "Gemelo", "Gemelo", "a", "a b", "ab", "b", "Ñu", "álamo"];

const INPUT = { name: "Maratón sub-4", level: "Intermedio", objective: "Maratón" };

// Rules every GroupRepository must follow. The database may already have other clubs,
// so each test works in its own club.
export function runGroupRepositoryContract(name: string, createFixture: () => GroupFixture): void {
  describe(`GroupRepository contract: ${name}`, () => {
    it("creates a Group with name, level and objective and no members", async () => {
      const { repo, createClub } = createFixture();
      const orgId = await createClub();

      const group = await repo.createGroup(orgId, INPUT, ANY_MANAGER);

      expect(group).toMatchObject({ ...INPUT, orgId, memberCount: 0 });
      await expect(repo.findGroup(orgId, group.id, null)).resolves.toEqual(group);
    });

    it("createGroup notifies the club's other Managers, not the author, its Athletes or another club", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      const colleague = await createUser("manager", orgId);
      await createUser("athlete", orgId);
      await createUser("manager", await createClub());

      const group = await repo.createGroup(orgId, INPUT, author);

      expect(sent()).toEqual([{ userId: colleague, type: GROUP_CREATED, payload: { orgId, groupId: group.id } }]);
    });

    it("createGroup in a club that does not exist throws OrganizationNotFoundError", async () => {
      const { repo } = createFixture();

      await expect(repo.createGroup(UNKNOWN_ID, INPUT, ANY_MANAGER)).rejects.toBeInstanceOf(OrganizationNotFoundError);
    });

    it("updates the three fields", async () => {
      const { repo, createClub } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);

      const changed = await repo.updateGroup(orgId, id, { name: "Media", level: "Avanzado", objective: "Media maratón" }, ANY_MANAGER);

      expect(changed).toMatchObject({ id, name: "Media", level: "Avanzado", objective: "Media maratón" });
    });

    it("updateGroup notifies the club's other Managers, not the author or its Athletes, for each field", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      const colleague = await createUser("manager", orgId);
      await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, author);

      // One field at a time, keeping the earlier changes: each save differs from the last in that field only
      let input = INPUT;
      for (const change of [{ name: "Media" }, { level: "Avanzado" }, { objective: "Media maratón" }]) {
        input = { ...input, ...change };
        const before = sent().length;

        await repo.updateGroup(orgId, id, input, author);

        expect(sent().slice(before)).toEqual([{ userId: colleague, type: GROUP_UPDATED, payload: { orgId, groupId: id } }]);
      }
    });

    it("updateGroup with the same name, level and objective returns the Group and notifies nobody", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      await createUser("manager", orgId);
      const group = await repo.createGroup(orgId, INPUT, author);
      const before = sent().length;

      await expect(repo.updateGroup(orgId, group.id, INPUT, author)).resolves.toEqual(group);

      expect(sent().slice(before)).toEqual([]);
    });

    it("a Group of another club reads as not found, to read, update, delete and list members", async () => {
      const { repo, createClub } = createFixture();
      const mine = await createClub();
      const other = await createClub();
      const { id } = await repo.createGroup(other, INPUT, ANY_MANAGER);

      await expect(repo.findGroup(mine, id, null)).resolves.toBeNull();
      await expect(repo.updateGroup(mine, id, INPUT, ANY_MANAGER)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.deleteGroup(mine, id, BY_ANY_MANAGER)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.listMemberIds(mine, id)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.findGroup(other, id, null)).resolves.not.toBeNull();
    });

    it("lists the club's Groups by name, and an Athlete's own Groups only", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const b = await repo.createGroup(orgId, { ...INPUT, name: "B" }, ANY_MANAGER);
      const a = await repo.createGroup(orgId, { ...INPUT, name: "A" }, ANY_MANAGER);
      await repo.createGroup(orgId, { ...INPUT, name: "C" }, ANY_MANAGER);
      await repo.addMember(orgId, b.id, athlete, ANY_MANAGER);
      await repo.addMember(orgId, a.id, athlete, ANY_MANAGER);

      expect((await repo.listGroups(orgId)).map((g) => g.name)).toEqual(["A", "B", "C"]);
      expect((await repo.listGroupsOf(orgId, athlete)).map((g) => g.name)).toEqual(["A", "B"]);
    });

    it("an Athlete can be in several Groups, and memberCount follows", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const one = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const two = await repo.createGroup(orgId, { ...INPUT, name: "Otro" }, ANY_MANAGER);

      await repo.addMember(orgId, one.id, athlete, ANY_MANAGER);
      await repo.addMember(orgId, two.id, athlete, ANY_MANAGER);

      await expect(repo.listMemberIds(orgId, one.id)).resolves.toEqual([athlete]);
      await expect(repo.findGroup(orgId, two.id, null)).resolves.toMatchObject({ memberCount: 1 });
    });

    it("addMember notifies the Athlete, and the club's other Managers with their own type", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      const colleague = await createUser("manager", orgId);
      const athlete = await createUser("athlete", orgId);
      await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, author);
      const before = sent().length;

      await repo.addMember(orgId, id, athlete, author);

      const payload = { orgId, groupId: id };
      expect(sent().slice(before)).toEqual([
        { userId: athlete, type: GROUP_MEMBER_ADDED, payload },
        { userId: colleague, type: CLUB_GROUP_MEMBER_ADDED, payload },
      ]);
    });

    it("addMember: adding twice throws AlreadyGroupMemberError and notifies nobody again", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      await repo.addMember(orgId, id, athlete, ANY_MANAGER);
      const before = sent().length;

      await expect(repo.addMember(orgId, id, athlete, ANY_MANAGER)).rejects.toBeInstanceOf(AlreadyGroupMemberError);

      expect(sent().slice(before)).toEqual([]);
    });

    it("findGroup with a memberId finds the Group only if that user is in it", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const [inside, outside] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
      const group = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      await repo.addMember(orgId, group.id, inside, ANY_MANAGER);

      await expect(repo.findGroup(orgId, group.id, inside)).resolves.toMatchObject({ id: group.id, memberCount: 1 });
      await expect(repo.findGroup(orgId, group.id, outside)).resolves.toBeNull();
      await expect(repo.findGroup(orgId, UNKNOWN_ID, inside)).resolves.toBeNull();
    });

    it("lists Groups with the same name by id, and in the same order in every implementation", async () => {
      const { repo, createClub } = createFixture();
      const orgId = await createClub();
      for (const name of ["b", "A", "a", "B", "Ñu", "álamo", "a b", "ab"]) {
        await repo.createGroup(orgId, { ...INPUT, name }, ANY_MANAGER);
      }
      const twin1 = await repo.createGroup(orgId, { ...INPUT, name: "Gemelo" }, ANY_MANAGER);
      const twin2 = await repo.createGroup(orgId, { ...INPUT, name: "Gemelo" }, ANY_MANAGER);

      const listed = await repo.listGroups(orgId);

      expect(listed.map((g) => g.name)).toEqual(ORDERED_NAMES);
      const twins = listed.filter((g) => g.name === "Gemelo").map((g) => g.id);
      expect(twins).toEqual([twin1.id, twin2.id].sort());
    });

    it("addMember: only an Athlete of that club (not a Manager, not someone from another club or none)", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const otherClub = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);

      for (const userId of [
        await createUser("manager", orgId),
        await createUser("athlete", otherClub),
        await createUser("none"),
      ]) {
        await expect(repo.addMember(orgId, id, userId, ANY_MANAGER)).rejects.toBeInstanceOf(NotClubAthleteError);
      }
      await expect(repo.listMemberIds(orgId, id)).resolves.toEqual([]);
    });

    it("addMember: unknown user, club or Group each have their own error", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);

      await expect(repo.addMember(orgId, id, UNKNOWN_ID, ANY_MANAGER)).rejects.toBeInstanceOf(UserNotFoundError);
      await expect(repo.addMember(UNKNOWN_ID, id, athlete, ANY_MANAGER)).rejects.toBeInstanceOf(OrganizationNotFoundError);
      await expect(repo.addMember(orgId, UNKNOWN_ID, athlete, ANY_MANAGER)).rejects.toBeInstanceOf(GroupNotFoundError);
    });

    it("addMember refuses a blocked Athlete of the club with BlockedAccountError and leaves the Group empty", async () => {
      const { repo, createClub, createUser, blockUser } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const athlete = await createUser("athlete", orgId);
      await blockUser(athlete);

      await expect(repo.addMember(orgId, id, athlete, ANY_MANAGER)).rejects.toBeInstanceOf(BlockedAccountError);
      await expect(repo.listMemberIds(orgId, id)).resolves.toEqual([]);
    });

    it("addMember answers NotClubAthleteError (not BlockedAccountError) for a blocked outsider", async () => {
      const { repo, createClub, createUser, blockUser } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const outsider = await createUser("none");
      await blockUser(outsider);

      await expect(repo.addMember(orgId, id, outsider, ANY_MANAGER)).rejects.toBeInstanceOf(NotClubAthleteError);
    });

    it("removeMember takes the Athlete out of that Group only", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const one = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const two = await repo.createGroup(orgId, { ...INPUT, name: "Otro" }, ANY_MANAGER);
      await repo.addMember(orgId, one.id, athlete, ANY_MANAGER);
      await repo.addMember(orgId, two.id, athlete, ANY_MANAGER);

      await repo.removeMember(orgId, one.id, athlete, ANY_MANAGER);

      await expect(repo.listMemberIds(orgId, one.id)).resolves.toEqual([]);
      await expect(repo.listMemberIds(orgId, two.id)).resolves.toEqual([athlete]);
    });

    it("removeMember notifies the Athlete, and the club's other Managers with their own type", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      const colleague = await createUser("manager", orgId);
      const athlete = await createUser("athlete", orgId);
      await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, author);
      await repo.addMember(orgId, id, athlete, author);
      const before = sent().length;

      await repo.removeMember(orgId, id, athlete, author);

      const payload = { orgId, groupId: id };
      expect(sent().slice(before)).toEqual([
        { userId: athlete, type: GROUP_MEMBER_REMOVED, payload },
        { userId: colleague, type: CLUB_GROUP_MEMBER_REMOVED, payload },
      ]);
    });

    it("removeMember of someone who is not in the Group throws NotGroupMemberError and notifies nobody", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const before = sent().length;

      await expect(repo.removeMember(orgId, id, athlete, ANY_MANAGER)).rejects.toBeInstanceOf(NotGroupMemberError);

      expect(sent().slice(before)).toEqual([]);
    });

    it("deleteGroup by a Manager notifies the club's other Managers, not the author or its Athletes", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const author = await createUser("manager", orgId);
      const colleague = await createUser("manager", orgId);
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, author);
      await repo.addMember(orgId, id, athlete, author);
      const before = sent().length;

      await repo.deleteGroup(orgId, id, { kind: "manager", userId: author });

      expect(sent().slice(before)).toEqual([{ userId: colleague, type: GROUP_DELETED, payload: { orgId, groupId: id } }]);
    });

    it("deleteGroup by an Admin notifies every Manager of the club", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      const adminId = await createUser("none");
      // In userId order, as they are notified
      const [first, second] = [await createUser("manager", orgId), await createUser("manager", orgId)].sort();
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const before = sent().length;

      await repo.deleteGroup(orgId, id, { kind: "admin", adminId });

      const payload = { orgId, groupId: id };
      expect(sent().slice(before)).toEqual([
        { userId: first, type: GROUP_DELETED, payload },
        { userId: second, type: GROUP_DELETED, payload },
      ]);
    });

    it("deleteGroup removes the Group and its memberships, and keeps the others", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const doomed = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      const kept = await repo.createGroup(orgId, { ...INPUT, name: "Otro" }, ANY_MANAGER);
      await repo.addMember(orgId, doomed.id, athlete, ANY_MANAGER);
      await repo.addMember(orgId, kept.id, athlete, ANY_MANAGER);

      await repo.deleteGroup(orgId, doomed.id, BY_ANY_MANAGER);

      await expect(repo.findGroup(orgId, doomed.id, null)).resolves.toBeNull();
      expect((await repo.listGroupsOf(orgId, athlete)).map((g) => g.id)).toEqual([kept.id]);
      await expect(repo.deleteGroup(orgId, doomed.id, BY_ANY_MANAGER)).rejects.toBeInstanceOf(GroupNotFoundError);
    });

    it("deleteGroup of a Group already deleted throws GroupNotFoundError and notifies nobody", async () => {
      const { repo, createClub, createUser, sent } = createFixture();
      const orgId = await createClub();
      await createUser("manager", orgId);
      const { id } = await repo.createGroup(orgId, INPUT, ANY_MANAGER);
      await repo.deleteGroup(orgId, id, BY_ANY_MANAGER);
      const before = sent().length;

      await expect(repo.deleteGroup(orgId, id, BY_ANY_MANAGER)).rejects.toBeInstanceOf(GroupNotFoundError);

      expect(sent().slice(before)).toEqual([]);
    });
  });
}
