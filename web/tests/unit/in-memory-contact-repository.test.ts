import { randomUUID } from "node:crypto";
import { runContactRepositoryContract } from "../support/contact-repository-contract";
import { InMemoryContactRepository } from "../support/in-memory-contact-repository";

// In memory there are no foreign keys: a user, a club or a Group is just a new id
runContactRepositoryContract("in memory", () => {
  const repo = new InMemoryContactRepository();
  return {
    repo,
    addUser: async () => randomUUID(),
    createClub: async () => randomUUID(),
    joinClub: async (orgId, userId) => repo.joinClub(orgId, userId),
    createGroup: async () => randomUUID(),
    joinGroup: async (groupId, userId) => repo.joinGroup(groupId, userId),
    findContact: async (u1, u2) => repo.findContact(u1, u2),
    addAcceptedContact: async (requesterId, targetId) =>
      repo.addAcceptedContact(requesterId, targetId),
    createDm: async (u1, u2) => repo.createDm(u1, u2),
    dmRemovedAt: async (conversationId) => repo.dmRemovedAt(conversationId),
    findDms: async (u1, u2) => repo.findDms(u1, u2),
  };
});
