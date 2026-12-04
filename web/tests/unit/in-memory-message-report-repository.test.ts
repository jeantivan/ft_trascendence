import { InMemoryMessageReportRepository } from "../support/in-memory-message-report-repository";
import { runMessageReportRepositoryContract } from "../support/message-report-repository-contract";

runMessageReportRepositoryContract("in memory", () => {
  const repo = new InMemoryMessageReportRepository();
  return {
    repo,
    createUser: async (nick) => repo.addUser(nick),
    emailOf: async (userId) => repo.emailOf(userId),
    // The in-memory DM does not need to know who is in it
    createDm: async () => repo.addDm(),
    createEventChat: async () => repo.addEventChat(),
    postMessage: async (conversationId, authorId, body, at) =>
      repo.addMessage(conversationId, authorId, body, at),
    withdrawMessage: async (messageId, at) => repo.withdrawMessage(messageId, at),
    readReports: async (messageId) => repo.readReports(messageId),
    readMessageDeletedAt: async (messageId) => repo.readMessageDeletedAt(messageId),
  };
});
