import { runGroupRepositoryContract } from "../support/group-repository-contract";
import { InMemoryGroupRepository } from "../support/in-memory-group-repository";

runGroupRepositoryContract("in memory", () => {
  const repo = new InMemoryGroupRepository();
  return {
    repo,
    createClub: async () => repo.addClub(),
    createUser: async (role, orgId) => repo.addUser(role === "none" ? null : role, orgId),
  };
});
