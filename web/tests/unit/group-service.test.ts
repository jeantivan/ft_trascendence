import { describe, expect, it } from "vitest";
import {
  CLUB_GROUP_MEMBER_ADDED,
  CLUB_GROUP_MEMBER_REMOVED,
  GROUP_MEMBER_ADDED,
  GROUP_MEMBER_REMOVED,
} from "@/lib/notifications/catalog";
import { GroupAccessDeniedError, GroupNotFoundError, GroupService } from "@/lib/org/group-service";
import type { OrgRole, OrgRoleCheck } from "@/lib/permissions/org-role";
import { InMemoryGroupRepository } from "../support/in-memory-group-repository";

const INPUT = { name: "Maratón sub-4", level: "Intermedio", objective: "Maratón" };

// The role check as the database would answer it: the user's role in the club, or none
function roleCheck(userId: string, role: OrgRole | null): OrgRoleCheck {
  return async (_orgId, roles) => {
    const user = { id: userId, email: "u@example.com", nick: "u", roleGlobal: "user" as const };
    if (!role) return { ok: false, reason: "not-member" };
    if (!roles.includes(role)) return { ok: false, reason: "wrong-role" };
    return { ok: true, user, role };
  };
}

function setup() {
  const repo = new InMemoryGroupRepository();
  const orgId = repo.addClub();
  const athlete = repo.addUser("athlete", orgId);
  const outsider = repo.addUser("athlete", orgId);
  const as = (userId: string, role: OrgRole | null) => new GroupService(repo, roleCheck(userId, role));
  return { repo, as, orgId, athlete, outsider, manager: as("manager-1", "manager") };
}

describe("GroupService", () => {
  it("createGroup and updateGroup validate the input with groupInputSchema", async () => {
    const { manager, orgId } = setup();
    const group = await manager.createGroup(orgId, { ...INPUT, name: "  Grupo  " });

    expect(group.name).toBe("Grupo");
    await expect(manager.createGroup(orgId, { name: "Sin nivel" })).rejects.toThrow();
    await expect(manager.updateGroup(orgId, group.id, { ...INPUT, level: "" })).rejects.toThrow();
  });

  it("an Athlete lists and reads only their own Groups; a Manager and an Admin read all", async () => {
    const { as, manager, orgId, athlete } = setup();
    const mine = await manager.createGroup(orgId, INPUT);
    const other = await manager.createGroup(orgId, { ...INPUT, name: "Otro" });
    await manager.addMember(orgId, mine.id, athlete);
    const asAthlete = as(athlete, "athlete");

    expect((await asAthlete.listGroups(orgId)).map((g) => g.id)).toEqual([mine.id]);
    expect((await manager.listGroups(orgId)).map((g) => g.id).sort()).toEqual([mine.id, other.id].sort());
    expect((await as("admin-1", "admin").listGroups(orgId)).length).toBe(2);
    await expect(asAthlete.getGroup(orgId, mine.id)).resolves.toMatchObject({ id: mine.id });
    await expect(as("admin-1", "admin").getGroup(orgId, other.id)).resolves.toMatchObject({ id: other.id });
  });

  it("an Athlete reading a Group they are not in gets the same GroupNotFoundError as a missing one", async () => {
    const { as, manager, orgId, outsider } = setup();
    const group = await manager.createGroup(orgId, INPUT);
    const asOutsider = as(outsider, "athlete");

    await expect(asOutsider.getGroup(orgId, group.id)).rejects.toBeInstanceOf(GroupNotFoundError);
    await expect(
      asOutsider.getGroup(orgId, "33333333-3333-4333-8333-333333333333"),
    ).rejects.toBeInstanceOf(GroupNotFoundError);
  });

  describe("checks membership and current role in each method, before touching anything", () => {
    it("an Athlete is refused every write with wrong-role and the Group stays as it was", async () => {
      const { as, manager, orgId, athlete } = setup();
      const group = await manager.createGroup(orgId, INPUT);
      const asAthlete = as(athlete, "athlete");

      const attempts = [
        () => asAthlete.createGroup(orgId, INPUT),
        () => asAthlete.updateGroup(orgId, group.id, { ...INPUT, name: "Cambiado" }),
        () => asAthlete.deleteGroup(orgId, group.id),
        () => asAthlete.addMember(orgId, group.id, athlete),
        () => asAthlete.removeMember(orgId, group.id, athlete),
        () => asAthlete.listMemberIds(orgId, group.id),
      ];
      for (const attempt of attempts) {
        await expect(attempt()).rejects.toMatchObject({ reason: "wrong-role" });
      }
      expect((await manager.listGroups(orgId)).map((g) => g.name)).toEqual([INPUT.name]);
      await expect(manager.listMemberIds(orgId, group.id)).resolves.toEqual([]);
    });

    it("someone who is not in the club is refused every method with not-member", async () => {
      const { as, manager, orgId } = setup();
      const group = await manager.createGroup(orgId, INPUT);
      const stranger = as("stranger", null);

      for (const attempt of [
        () => stranger.listGroups(orgId),
        () => stranger.getGroup(orgId, group.id),
        () => stranger.deleteGroup(orgId, group.id),
        () => stranger.createGroup(orgId, INPUT),
      ]) {
        const error = await attempt().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(GroupAccessDeniedError);
        expect(error).toMatchObject({ reason: "not-member" });
      }
    });

    it("an Admin may delete but not create, update or change members", async () => {
      const { as, manager, orgId, athlete } = setup();
      const group = await manager.createGroup(orgId, INPUT);
      const admin = as("admin-1", "admin");

      await expect(admin.createGroup(orgId, INPUT)).rejects.toMatchObject({ reason: "wrong-role" });
      await expect(admin.addMember(orgId, group.id, athlete)).rejects.toMatchObject({ reason: "wrong-role" });
      await expect(admin.deleteGroup(orgId, group.id)).resolves.toBeUndefined();
    });
  });

  it("deleteGroup audits an Admin with their id and a Manager not at all", async () => {
    const { repo, as, manager, orgId } = setup();
    const byAdmin = await manager.createGroup(orgId, INPUT);
    const byManager = await manager.createGroup(orgId, { ...INPUT, name: "Otro" });

    await as("admin-1", "admin").deleteGroup(orgId, byAdmin.id);
    await manager.deleteGroup(orgId, byManager.id);

    expect(repo.auditedDeletions).toEqual([{ adminId: "admin-1", groupId: byAdmin.id }]);
  });

  // The Athlete and the calling Manager are both plain strings: this catches them crossed
  it("addMember and removeMember tell the Athlete and the other Managers, not the Manager who calls", async () => {
    const { repo, as, orgId, athlete } = setup();
    const author = repo.addUser("manager", orgId);
    const colleague = repo.addUser("manager", orgId);
    const manager = as(author, "manager");
    const group = await manager.createGroup(orgId, INPUT);
    const payload = { orgId, groupId: group.id };
    const before = repo.sent.length;

    await manager.addMember(orgId, group.id, athlete);
    await manager.removeMember(orgId, group.id, athlete);

    expect(repo.sent.slice(before)).toEqual([
      { userId: athlete, type: GROUP_MEMBER_ADDED, payload },
      { userId: colleague, type: CLUB_GROUP_MEMBER_ADDED, payload },
      { userId: athlete, type: GROUP_MEMBER_REMOVED, payload },
      { userId: colleague, type: CLUB_GROUP_MEMBER_REMOVED, payload },
    ]);
  });
});
