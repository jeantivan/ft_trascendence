import { describe, expect, it } from "vitest";
import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  NotClubAthleteError,
  NotGroupMemberError,
  type GroupRepository,
} from "@/lib/org/group-repository";
import { OrganizationNotFoundError, UserNotFoundError } from "@/lib/org/club-locks";
import { BlockedAccountError } from "@/lib/org/organization-repository";

// A valid id that nothing has
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333333";

export interface GroupFixture {
  repo: GroupRepository;
  createClub(): Promise<string>;
  // A user that is an Athlete (or Manager) of the club; "none" is a user of no club
  createUser(role: "athlete" | "manager" | "none", orgId?: string): Promise<string>;
  blockUser(userId: string): Promise<void>;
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

      const group = await repo.createGroup(orgId, INPUT);

      expect(group).toMatchObject({ ...INPUT, orgId, memberCount: 0 });
      await expect(repo.findGroup(orgId, group.id, null)).resolves.toEqual(group);
    });

    it("createGroup in a club that does not exist throws OrganizationNotFoundError", async () => {
      const { repo } = createFixture();

      await expect(repo.createGroup(UNKNOWN_ID, INPUT)).rejects.toBeInstanceOf(OrganizationNotFoundError);
    });

    it("updates the three fields", async () => {
      const { repo, createClub } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT);

      const changed = await repo.updateGroup(orgId, id, { name: "Media", level: "Avanzado", objective: "Media maratón" });

      expect(changed).toMatchObject({ id, name: "Media", level: "Avanzado", objective: "Media maratón" });
    });

    it("a Group of another club reads as not found, to read, update, delete and list members", async () => {
      const { repo, createClub } = createFixture();
      const mine = await createClub();
      const other = await createClub();
      const { id } = await repo.createGroup(other, INPUT);

      await expect(repo.findGroup(mine, id, null)).resolves.toBeNull();
      await expect(repo.updateGroup(mine, id, INPUT)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.deleteGroup(mine, id, null)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.listMemberIds(mine, id)).rejects.toBeInstanceOf(GroupNotFoundError);
      await expect(repo.findGroup(other, id, null)).resolves.not.toBeNull();
    });

    it("lists the club's Groups by name, and an Athlete's own Groups only", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const b = await repo.createGroup(orgId, { ...INPUT, name: "B" });
      const a = await repo.createGroup(orgId, { ...INPUT, name: "A" });
      await repo.createGroup(orgId, { ...INPUT, name: "C" });
      await repo.addMember(orgId, b.id, athlete);
      await repo.addMember(orgId, a.id, athlete);

      expect((await repo.listGroups(orgId)).map((g) => g.name)).toEqual(["A", "B", "C"]);
      expect((await repo.listGroupsOf(orgId, athlete)).map((g) => g.name)).toEqual(["A", "B"]);
    });

    it("an Athlete can be in several Groups, and memberCount follows", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const one = await repo.createGroup(orgId, INPUT);
      const two = await repo.createGroup(orgId, { ...INPUT, name: "Otro" });

      await repo.addMember(orgId, one.id, athlete);
      await repo.addMember(orgId, two.id, athlete);

      await expect(repo.listMemberIds(orgId, one.id)).resolves.toEqual([athlete]);
      await expect(repo.findGroup(orgId, two.id, null)).resolves.toMatchObject({ memberCount: 1 });
    });

    it("addMember: adding twice throws AlreadyGroupMemberError", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT);
      await repo.addMember(orgId, id, athlete);

      await expect(repo.addMember(orgId, id, athlete)).rejects.toBeInstanceOf(AlreadyGroupMemberError);
    });

    it("findGroup with a memberId finds the Group only if that user is in it", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const [inside, outside] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
      const group = await repo.createGroup(orgId, INPUT);
      await repo.addMember(orgId, group.id, inside);

      await expect(repo.findGroup(orgId, group.id, inside)).resolves.toMatchObject({ id: group.id, memberCount: 1 });
      await expect(repo.findGroup(orgId, group.id, outside)).resolves.toBeNull();
      await expect(repo.findGroup(orgId, UNKNOWN_ID, inside)).resolves.toBeNull();
    });

    it("lists Groups with the same name by id, and in the same order in every implementation", async () => {
      const { repo, createClub } = createFixture();
      const orgId = await createClub();
      for (const name of ["b", "A", "a", "B", "Ñu", "álamo", "a b", "ab"]) {
        await repo.createGroup(orgId, { ...INPUT, name });
      }
      const twin1 = await repo.createGroup(orgId, { ...INPUT, name: "Gemelo" });
      const twin2 = await repo.createGroup(orgId, { ...INPUT, name: "Gemelo" });

      const listed = await repo.listGroups(orgId);

      expect(listed.map((g) => g.name)).toEqual(ORDERED_NAMES);
      const twins = listed.filter((g) => g.name === "Gemelo").map((g) => g.id);
      expect(twins).toEqual([twin1.id, twin2.id].sort());
    });

    it("addMember: only an Athlete of that club (not a Manager, not someone from another club or none)", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const otherClub = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT);

      for (const userId of [
        await createUser("manager", orgId),
        await createUser("athlete", otherClub),
        await createUser("none"),
      ]) {
        await expect(repo.addMember(orgId, id, userId)).rejects.toBeInstanceOf(NotClubAthleteError);
      }
      await expect(repo.listMemberIds(orgId, id)).resolves.toEqual([]);
    });

    it("addMember: unknown user, club or Group each have their own error", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT);

      await expect(repo.addMember(orgId, id, UNKNOWN_ID)).rejects.toBeInstanceOf(UserNotFoundError);
      await expect(repo.addMember(UNKNOWN_ID, id, athlete)).rejects.toBeInstanceOf(OrganizationNotFoundError);
      await expect(repo.addMember(orgId, UNKNOWN_ID, athlete)).rejects.toBeInstanceOf(GroupNotFoundError);
    });

    it("addMember refuses a blocked Athlete of the club with BlockedAccountError and leaves the Group empty", async () => {
      const { repo, createClub, createUser, blockUser } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT);
      const athlete = await createUser("athlete", orgId);
      await blockUser(athlete);

      await expect(repo.addMember(orgId, id, athlete)).rejects.toBeInstanceOf(BlockedAccountError);
      await expect(repo.listMemberIds(orgId, id)).resolves.toEqual([]);
    });

    it("addMember answers NotClubAthleteError (not BlockedAccountError) for a blocked outsider", async () => {
      const { repo, createClub, createUser, blockUser } = createFixture();
      const orgId = await createClub();
      const { id } = await repo.createGroup(orgId, INPUT);
      const outsider = await createUser("none");
      await blockUser(outsider);

      await expect(repo.addMember(orgId, id, outsider)).rejects.toBeInstanceOf(NotClubAthleteError);
    });

    it("removeMember takes the Athlete out of that Group only", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const one = await repo.createGroup(orgId, INPUT);
      const two = await repo.createGroup(orgId, { ...INPUT, name: "Otro" });
      await repo.addMember(orgId, one.id, athlete);
      await repo.addMember(orgId, two.id, athlete);

      await repo.removeMember(orgId, one.id, athlete);

      await expect(repo.listMemberIds(orgId, one.id)).resolves.toEqual([]);
      await expect(repo.listMemberIds(orgId, two.id)).resolves.toEqual([athlete]);
    });

    it("removeMember of someone who is not in the Group throws NotGroupMemberError", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const { id } = await repo.createGroup(orgId, INPUT);

      await expect(repo.removeMember(orgId, id, athlete)).rejects.toBeInstanceOf(NotGroupMemberError);
    });

    it("deleteGroup removes the Group and its memberships, and keeps the others", async () => {
      const { repo, createClub, createUser } = createFixture();
      const orgId = await createClub();
      const athlete = await createUser("athlete", orgId);
      const doomed = await repo.createGroup(orgId, INPUT);
      const kept = await repo.createGroup(orgId, { ...INPUT, name: "Otro" });
      await repo.addMember(orgId, doomed.id, athlete);
      await repo.addMember(orgId, kept.id, athlete);

      await repo.deleteGroup(orgId, doomed.id, null);

      await expect(repo.findGroup(orgId, doomed.id, null)).resolves.toBeNull();
      expect((await repo.listGroupsOf(orgId, athlete)).map((g) => g.id)).toEqual([kept.id]);
      await expect(repo.deleteGroup(orgId, doomed.id, null)).rejects.toBeInstanceOf(GroupNotFoundError);
    });
  });
}
