import { randomUUID } from "node:crypto";
import { runEventChatRepositoryContract } from "../support/event-chat-repository-contract";
import { InMemoryEventChatRepository } from "../support/in-memory-event-chat-repository";

// In memory there are no foreign keys: a club is just a new id
runEventChatRepositoryContract("in memory", () => {
  const repo = new InMemoryEventChatRepository();
  return {
    repo,
    createClub: async () => randomUUID(),
    addMember: async (orgId, role, nick, image) => repo.addMember(orgId, role, nick ?? null, image ?? null),
    addEvent: async (orgId) => repo.addEvent(orgId),
    setChatParticipant: async (eventId, userId, removedAt) => repo.setChatParticipant(eventId, userId, removedAt),
    cancelEvent: async (eventId) => repo.cancelEvent(eventId),
    removeMembership: async (orgId, userId) => repo.removeMembership(orgId, userId),
  };
});
