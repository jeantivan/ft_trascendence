import { runDmRepositoryContract } from "../support/dm-repository-contract";
import { InMemoryDmRepository } from "../support/in-memory-dm-repository";

// In memory there are no foreign keys: a user is just a new id
runDmRepositoryContract("in memory", () => {
  const repo = new InMemoryDmRepository();
  return {
    repo,
    addUser: async (nick, image) => repo.addUser(nick ?? null, image ?? null),
    createDm: async (u1, u2) => repo.createConversation("dm", [u1, u2]),
    setRemovedAt: async (conversationId, userId, removedAt) => repo.setRemovedAt(conversationId, userId, removedAt),
    addAcceptedContact: async (u1, u2) => repo.addAcceptedContact(u1, u2),
    addMessage: async (conversationId, authorId, body) => repo.addMessage(conversationId, authorId, body),
    deleteMessage: async (messageId) => repo.deleteMessage(messageId),
    createEventChat: async (userId) => repo.createConversation("event", [userId]),
    deleteUser: async (userId) => repo.deleteUser(userId),
  };
});
