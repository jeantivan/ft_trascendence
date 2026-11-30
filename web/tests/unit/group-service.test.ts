import { describe, expect, it } from "vitest";
import { GroupNotFoundError, GroupService } from "@/lib/org/group-service";
import { InMemoryGroupRepository } from "../support/in-memory-group-repository";

const INPUT = { name: "Maratón sub-4", level: "Intermedio", objective: "Maratón" };

function setup() {
  const repo = new InMemoryGroupRepository();
  const orgId = repo.addClub();
  const athlete = repo.addUser("athlete", orgId);
  const outsider = repo.addUser("athlete", orgId);
  return { repo, service: new GroupService(repo), orgId, athlete, outsider };
}

describe("GroupService", () => {
  it("createGroup and updateGroup validate the input with groupInputSchema", async () => {
    const { service, orgId } = setup();
    const group = await service.createGroup(orgId, { ...INPUT, name: "  Grupo  " });

    expect(group.name).toBe("Grupo");
    await expect(service.createGroup(orgId, { name: "Sin nivel" })).rejects.toThrow();
    await expect(service.updateGroup(orgId, group.id, { ...INPUT, level: "" })).rejects.toThrow();
  });

  it("an Athlete lists and reads only their own Groups; a Manager and an Admin read all", async () => {
    const { service, orgId, athlete } = setup();
    const mine = await service.createGroup(orgId, INPUT);
    const other = await service.createGroup(orgId, { ...INPUT, name: "Otro" });
    await service.addMember(orgId, mine.id, athlete);
    const asAthlete = { id: athlete, role: "athlete" } as const;

    expect((await service.listGroups(asAthlete, orgId)).map((g) => g.id)).toEqual([mine.id]);
    expect((await service.listGroups({ id: "x", role: "manager" }, orgId)).map((g) => g.id).sort()).toEqual(
      [mine.id, other.id].sort(),
    );
    expect((await service.listGroups({ id: "x", role: "admin" }, orgId)).length).toBe(2);
    await expect(service.getGroup(asAthlete, orgId, mine.id)).resolves.toMatchObject({ id: mine.id });
    await expect(service.getGroup({ id: "x", role: "admin" }, orgId, other.id)).resolves.toMatchObject({ id: other.id });
  });

  it("an Athlete reading a Group they are not in gets the same GroupNotFoundError as a missing one", async () => {
    const { service, orgId, outsider } = setup();
    const group = await service.createGroup(orgId, INPUT);
    const asOutsider = { id: outsider, role: "athlete" } as const;

    await expect(service.getGroup(asOutsider, orgId, group.id)).rejects.toBeInstanceOf(GroupNotFoundError);
    await expect(
      service.getGroup(asOutsider, orgId, "33333333-3333-4333-8333-333333333333"),
    ).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});
