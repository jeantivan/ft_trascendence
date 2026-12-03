import { describe, expect, it } from "vitest";
import { runGroupRepositoryContract } from "../support/group-repository-contract";
import { InMemoryGroupRepository } from "../support/in-memory-group-repository";

runGroupRepositoryContract("in memory", () => {
  const repo = new InMemoryGroupRepository();
  return {
    repo,
    createClub: async () => repo.addClub(),
    createUser: async (role, orgId) => repo.addUser(role === "none" ? null : role, orgId),
    blockUser: async (userId) => repo.blockUser(userId),
  };
});

describe("InMemoryGroupRepository audit", () => {
  it("deleteGroup keeps an audit entry only when it gets an adminId", async () => {
    const repo = new InMemoryGroupRepository();
    const orgId = repo.addClub();
    const byAdmin = await repo.createGroup(orgId, { name: "A", level: "x", objective: "y" });
    const byManager = await repo.createGroup(orgId, { name: "B", level: "x", objective: "y" });

    await repo.deleteGroup(orgId, byAdmin.id, "admin-1");
    await repo.deleteGroup(orgId, byManager.id, null);

    expect(repo.auditedDeletions).toEqual([{ adminId: "admin-1", groupId: byAdmin.id }]);
  });
});
