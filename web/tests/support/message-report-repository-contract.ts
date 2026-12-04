import { describe, expect, it } from "vitest";
import type { MessageReportRepository } from "@/lib/social/message-report-repository";

// A message id that no message has
const UNKNOWN_MESSAGE_ID = BigInt(999_999_999);

// A fixed "now", so no test depends on the clock
const NOW = new Date("2030-01-01T10:00:00.000Z");

// What each implementation gives the contract: the repository, and a way to put
// in it what the interface cannot create (users, chats and messages)
export interface MessageReportFixture {
  repo: MessageReportRepository;
  // A user with this nick; the email is made up
  createUser(nick: string): Promise<string>;
  // A DM between two users; returns the conversation id
  createDm(userA: string, userB: string): Promise<string>;
  // A message in a conversation; at is its createdAt
  postMessage(conversationId: string, authorId: string, body: string, at: Date): Promise<bigint>;
}

// Rules every MessageReportRepository must follow (#156)
export function runMessageReportRepositoryContract(
  name: string,
  createFixture: () => MessageReportFixture,
): void {
  describe(`MessageReportRepository contract: ${name}`, () => {
    // Two users with a DM and one message of the first one
    async function dmWithMessage(fixture: MessageReportFixture) {
      const author = await fixture.createUser("autora");
      const reporter = await fixture.createUser("denunciante");
      const conversationId = await fixture.createDm(author, reporter);
      const messageId = await fixture.postMessage(conversationId, author, "Hola", NOW);
      return { author, reporter, conversationId, messageId };
    }

    describe("createReport", () => {
      it("creates a report and returns its id", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);

        const result = await fixture.repo.createReport(messageId, reporter, "spam", NOW);

        expect(result).toEqual({ ok: true, reportId: expect.any(String) });
      });

      it("a second report of the same user on the same message is a duplicate", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);

        const again = await fixture.repo.createReport(messageId, reporter, "harassment", NOW);

        expect(again).toEqual({ ok: false, reason: "duplicate" });
      });

      it("two users can report the same message", async () => {
        const fixture = createFixture();
        const { author, reporter, messageId } = await dmWithMessage(fixture);
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);

        // The author reports too: the repository does not check who may report (PR B does)
        const second = await fixture.repo.createReport(messageId, author, "other", NOW);

        expect(second).toEqual({ ok: true, reportId: expect.any(String) });
      });

      it("a message that does not exist is message-not-found", async () => {
        const fixture = createFixture();
        const reporter = await fixture.createUser("denunciante");

        const result = await fixture.repo.createReport(UNKNOWN_MESSAGE_ID, reporter, "spam", NOW);

        expect(result).toEqual({ ok: false, reason: "message-not-found" });
      });
    });
  });
}
