import { describe, expect, it } from "vitest";
import { ANY_MANAGER, BY_ANY_MANAGER, runGroupRepositoryContract } from "../support/group-repository-contract";
import { InMemoryGroupRepository } from "../support/in-memory-group-repository";

runGroupRepositoryContract("in memory", () => {
  const repo = new InMemoryGroupRepository();
  return {
    repo,
    createClub: async () => repo.addClub(),
    createUser: async (role, orgId) => repo.addUser(role === "none" ? null : role, orgId),
    blockUser: async (userId) => repo.blockUser(userId),
    sent: () => repo.sent,
  };
});

describe("InMemoryGroupRepository audit", () => {
  it("deleteGroup keeps an audit entry only when the actor is an Admin", async () => {
    const repo = new InMemoryGroupRepository();
    const orgId = repo.addClub();
    const byAdmin = await repo.createGroup(orgId, { name: "A", level: "x", objective: "y" }, ANY_MANAGER);
    const byManager = await repo.createGroup(orgId, { name: "B", level: "x", objective: "y" }, ANY_MANAGER);

    await repo.deleteGroup(orgId, byAdmin.id, { kind: "admin", adminId: "admin-1" });
    await repo.deleteGroup(orgId, byManager.id, BY_ANY_MANAGER);

    expect(repo.auditedDeletions).toEqual([{ adminId: "admin-1", groupId: byAdmin.id }]);
  });
});
