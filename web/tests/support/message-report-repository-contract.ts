import { describe, expect, it } from "vitest";
import type { MessageReportStatus } from "@/generated/prisma/enums";
import type {
  ClosedReports,
  DecideReportsResult,
  ReportedConversation,
  MessageReportRepository,
  ReportedChat,
} from "@/lib/social/message-report-repository";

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
  // The email the fixture gave the user
  emailOf(userId: string): Promise<string>;
  // A DM between two users; returns the conversation id
  createDm(userA: string, userB: string): Promise<string>;
  // A club, an Event in it and the Event's chat. chat is what the views must
  // show of it
  createEventChat(): Promise<{ conversationId: string; chat: ReportedChat }>;
  // A message in a conversation; at is its createdAt
  postMessage(conversationId: string, authorId: string, body: string, at: Date): Promise<bigint>;
  // The author or a Manager withdraws the message (sets deletedAt)
  withdrawMessage(messageId: bigint, at: Date): Promise<void>;
  // What the interface has no read for: the decision fields of each report
  // (sorted by reporterId) and the message's deletedAt
  readReports(messageId: bigint): Promise<StoredDecision[]>;
  readMessageDeletedAt(messageId: bigint): Promise<Date | null>;
}

export type StoredDecision = {
  reporterId: string | null;
  status: MessageReportStatus;
  resolvedAt: Date | null;
  resolvedById: string | null;
};

// When the Admin decides, and an earlier moment when the author withdrew the
// message: not NOW, so the tests show each date comes from its parameter
const DECIDED_AT = new Date("2030-01-01T12:00:00.000Z");
const WITHDRAWN_AT = new Date("2030-01-01T11:00:00.000Z");
// Moments after NOW, for a conversation with several messages or reports in order
const LATER = new Date("2030-01-01T10:05:00.000Z");
const LATEST = new Date("2030-01-01T10:10:00.000Z");

// The reporters a decision returns, sorted: their order is not part of the contract
function closedReporters(result: DecideReportsResult): string[] {
  return result.ok ? [...result.reporterIds].sort() : [];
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

      it("a withdrawn message is message-not-found and gets no report", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        await fixture.withdrawMessage(messageId, NOW);

        const result = await fixture.repo.createReport(messageId, reporter, "spam", LATER);

        expect(result).toEqual({ ok: false, reason: "message-not-found" });
        expect(await fixture.readReports(messageId)).toEqual([]);
      });
    });

    describe("createReport afterWrite", () => {
      it("runs once with the id of the new report", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        const calls: { reportId: string }[] = [];

        const result = await fixture.repo.createReport(messageId, reporter, "spam", NOW, async (_tx, created) => {
          calls.push(created);
        });

        expect(result.ok).toBe(true);
        expect(calls).toEqual([{ reportId: result.ok ? result.reportId : "" }]);
      });

      it("does not run for a duplicate or a missing message", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);
        let calls = 0;
        const count = async () => {
          calls += 1;
        };

        await fixture.repo.createReport(messageId, reporter, "other", NOW, count);
        await fixture.repo.createReport(UNKNOWN_MESSAGE_ID, reporter, "other", NOW, count);

        expect(calls).toBe(0);
      });

      it("a failing afterWrite leaves no report", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);

        const report = fixture.repo.createReport(messageId, reporter, "spam", NOW, async () => {
          throw new Error("boom");
        });

        await expect(report).rejects.toThrow("boom");
        expect(await fixture.readReports(messageId)).toEqual([]);
      });
    });

    describe("decideReports", () => {
      // A message with two pending reports, and an Admin to decide
      async function reportedTwice(fixture: MessageReportFixture) {
        const { author, reporter, messageId } = await dmWithMessage(fixture);
        const second = await fixture.createUser("segunda");
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);
        await fixture.repo.createReport(messageId, second, "harassment", NOW);
        const admin = await fixture.createUser("admin");
        return { author, reporter, second, messageId, admin };
      }

      it("dismissed closes every pending report and leaves the message as it is", async () => {
        const fixture = createFixture();
        const { reporter, second, messageId, admin } = await reportedTwice(fixture);

        const result = await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT);

        expect(result).toMatchObject({ ok: true, closedCount: 2 });
        expect(closedReporters(result)).toEqual([reporter, second].sort());
        for (const report of await fixture.readReports(messageId)) {
          expect(report).toMatchObject({ status: "dismissed", resolvedAt: DECIDED_AT, resolvedById: admin });
        }
        expect(await fixture.readMessageDeletedAt(messageId)).toBeNull();
      });

      it("resolved closes every pending report and withdraws the message", async () => {
        const fixture = createFixture();
        const { reporter, second, messageId, admin } = await reportedTwice(fixture);

        const result = await fixture.repo.decideReports(messageId, admin, "resolved", DECIDED_AT);

        expect(result).toMatchObject({ ok: true, closedCount: 2 });
        expect(closedReporters(result)).toEqual([reporter, second].sort());
        for (const report of await fixture.readReports(messageId)) {
          expect(report).toMatchObject({ status: "resolved", resolvedAt: DECIDED_AT, resolvedById: admin });
        }
        expect(await fixture.readMessageDeletedAt(messageId)).toEqual(DECIDED_AT);
      });

      it("resolved keeps the deletedAt of a message the author already withdrew", async () => {
        const fixture = createFixture();
        const { messageId, admin } = await reportedTwice(fixture);
        await fixture.withdrawMessage(messageId, WITHDRAWN_AT);

        await fixture.repo.decideReports(messageId, admin, "resolved", DECIDED_AT);

        expect(await fixture.readMessageDeletedAt(messageId)).toEqual(WITHDRAWN_AT);
      });

      // Rebeca's case on #340: the Admin's view showed two reporters, a third one
      // reported before the decision. The decision closes it too and returns its
      // reporter, so #105 can tell all three
      it("a report made after the Admin opened the conversation is closed and its reporter returned", async () => {
        const fixture = createFixture();
        const { reporter, second, messageId, admin } = await reportedTwice(fixture);
        const view = await fixture.repo.getReportedConversation(messageId);
        const late = await fixture.createUser("tardia");
        await fixture.repo.createReport(messageId, late, "other", LATER);

        const result = await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT);

        expect(view?.reports).toHaveLength(2);
        expect(result).toMatchObject({ ok: true, closedCount: 3 });
        expect(closedReporters(result)).toEqual([reporter, second, late].sort());
      });

      it("a second decision is already-decided and changes nothing", async () => {
        const fixture = createFixture();
        const { messageId, admin } = await reportedTwice(fixture);
        await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT);
        const other = await fixture.createUser("otro-admin");

        const again = await fixture.repo.decideReports(messageId, other, "resolved", NOW);

        expect(again).toEqual({ ok: false, reason: "already-decided" });
        for (const report of await fixture.readReports(messageId)) {
          expect(report).toMatchObject({ status: "dismissed", resolvedAt: DECIDED_AT, resolvedById: admin });
        }
        expect(await fixture.readMessageDeletedAt(messageId)).toBeNull();
      });

      it("a message without reports, or that does not exist, is not-found", async () => {
        const fixture = createFixture();
        const { messageId } = await dmWithMessage(fixture);
        const admin = await fixture.createUser("admin");

        expect(await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT)).toEqual({
          ok: false,
          reason: "not-found",
        });
        expect(await fixture.repo.decideReports(UNKNOWN_MESSAGE_ID, admin, "dismissed", DECIDED_AT)).toEqual({
          ok: false,
          reason: "not-found",
        });
      });
    });

    describe("decideReports afterWrite", () => {
      // A DM message with one pending report, and an Admin to decide
      async function reportedOnce(fixture: MessageReportFixture) {
        const { author, reporter, messageId } = await dmWithMessage(fixture);
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);
        const admin = await fixture.createUser("admin");
        return { author, reporter, messageId, admin };
      }

      // Decides and returns what each call to afterWrite got
      async function decide(
        fixture: MessageReportFixture,
        messageId: bigint,
        adminId: string,
        decision: "dismissed" | "resolved",
      ): Promise<ClosedReports[]> {
        const calls: ClosedReports[] = [];
        await fixture.repo.decideReports(messageId, adminId, decision, DECIDED_AT, async (_tx, closed) => {
          calls.push(closed);
        });
        return calls;
      }

      it("gets who to tell, the chat and that the message was withdrawn", async () => {
        const fixture = createFixture();
        const { author, reporter, messageId, admin } = await reportedOnce(fixture);

        const calls = await decide(fixture, messageId, admin, "resolved");

        expect(calls).toEqual([
          { reporterIds: [reporter], authorId: author, chat: { kind: "dm" }, withdrawn: true },
        ]);
      });

      it("withdrawn is false when dismissed, and when the message was already withdrawn", async () => {
        const fixture = createFixture();
        const first = await reportedOnce(fixture);
        const dismissed = await decide(fixture, first.messageId, first.admin, "dismissed");

        const second = createFixture();
        const other = await reportedOnce(second);
        await second.withdrawMessage(other.messageId, WITHDRAWN_AT);
        const resolved = await decide(second, other.messageId, other.admin, "resolved");

        expect(dismissed).toEqual([expect.objectContaining({ withdrawn: false })]);
        expect(resolved).toEqual([expect.objectContaining({ withdrawn: false })]);
      });

      it("does not run when nothing is closed", async () => {
        const fixture = createFixture();
        const { messageId, admin } = await reportedOnce(fixture);
        await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT);

        expect(await decide(fixture, messageId, admin, "resolved")).toEqual([]);
        expect(await decide(fixture, UNKNOWN_MESSAGE_ID, admin, "resolved")).toEqual([]);
      });

      it("a failing afterWrite rolls the whole decision back", async () => {
        const fixture = createFixture();
        const { messageId, admin } = await reportedOnce(fixture);

        const decision = fixture.repo.decideReports(messageId, admin, "resolved", DECIDED_AT, async () => {
          throw new Error("boom");
        });

        await expect(decision).rejects.toThrow("boom");
        for (const report of await fixture.readReports(messageId)) {
          expect(report).toMatchObject({ status: "pending", resolvedAt: null, resolvedById: null });
        }
        expect(await fixture.readMessageDeletedAt(messageId)).toBeNull();
      });
    });

    describe("getReportedConversation", () => {
      it("runs onRead once with what it returns, and not when there is nothing to show", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        const seen: ReportedConversation[] = [];
        const onRead = async (_tx: unknown, view: ReportedConversation) => {
          seen.push(view);
        };
        expect(await fixture.repo.getReportedConversation(messageId, onRead)).toBeNull();
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);

        const view = await fixture.repo.getReportedConversation(messageId, onRead);

        expect(seen).toEqual([view]);
      });

      it("a failing onRead shows nothing", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);

        const read = fixture.repo.getReportedConversation(messageId, async () => {
          throw new Error("boom");
        });

        await expect(read).rejects.toThrow("boom");
      });

      it("shows the pending reports and every message of the DM, withdrawn ones too", async () => {
        const fixture = createFixture();
        const author = await fixture.createUser("autora");
        const reporter = await fixture.createUser("denunciante");
        const second = await fixture.createUser("segunda");
        const conversationId = await fixture.createDm(author, reporter);
        const first = await fixture.postMessage(conversationId, reporter, "Hola", NOW);
        const reported = await fixture.postMessage(conversationId, author, "Insulto", LATER);
        const withdrawn = await fixture.postMessage(conversationId, author, "Otro", LATEST);
        await fixture.withdrawMessage(withdrawn, LATEST);
        // A message of another conversation must not show up
        const otherDm = await fixture.createDm(author, second);
        await fixture.postMessage(otherDm, author, "Aparte", NOW);
        await fixture.repo.createReport(reported, reporter, "harassment", LATER);
        await fixture.repo.createReport(reported, second, "spam", LATEST);

        const view = await fixture.repo.getReportedConversation(reported);

        expect(view).toEqual({
          messageId: reported,
          chat: { kind: "dm" },
          reports: [
            { reporterId: reporter, reporterNick: "denunciante", reason: "harassment", createdAt: LATER },
            { reporterId: second, reporterNick: "segunda", reason: "spam", createdAt: LATEST },
          ],
          messages: [
            { id: first, authorId: reporter, authorNick: "denunciante", body: "Hola", createdAt: NOW, deletedAt: null },
            { id: reported, authorId: author, authorNick: "autora", body: "Insulto", createdAt: LATER, deletedAt: null },
            { id: withdrawn, authorId: author, authorNick: "autora", body: "Otro", createdAt: LATEST, deletedAt: LATEST },
          ],
        });
      });

      it("says which Event and club the chat belongs to", async () => {
        const fixture = createFixture();
        const author = await fixture.createUser("autora");
        const reporter = await fixture.createUser("denunciante");
        const { conversationId, chat } = await fixture.createEventChat();
        const messageId = await fixture.postMessage(conversationId, author, "Insulto", NOW);
        await fixture.repo.createReport(messageId, reporter, "inappropriate", NOW);

        const view = await fixture.repo.getReportedConversation(messageId);

        expect(chat.kind).toBe("event");
        expect(view?.chat).toEqual(chat);
      });

      it("is null when every report is decided, when there is none and for an unknown message", async () => {
        const fixture = createFixture();
        const { reporter, messageId } = await dmWithMessage(fixture);
        const admin = await fixture.createUser("admin");

        expect(await fixture.repo.getReportedConversation(messageId)).toBeNull();
        await fixture.repo.createReport(messageId, reporter, "spam", NOW);
        await fixture.repo.decideReports(messageId, admin, "dismissed", DECIDED_AT);
        expect(await fixture.repo.getReportedConversation(messageId)).toBeNull();
        expect(await fixture.repo.getReportedConversation(UNKNOWN_MESSAGE_ID)).toBeNull();
      });
    });

    describe("listPendingReports", () => {
      it("gives one row per message with pending reports, oldest first report first", async () => {
        const fixture = createFixture();
        const author = await fixture.createUser("autora");
        const r1 = await fixture.createUser("r1");
        const r2 = await fixture.createUser("r2");
        const r3 = await fixture.createUser("r3");
        const admin = await fixture.createUser("admin");
        const dm = await fixture.createDm(author, r1);
        const inDm = await fixture.postMessage(dm, author, "Insulto", NOW);
        const event = await fixture.createEventChat();
        const inEvent = await fixture.postMessage(event.conversationId, author, "Spam", NOW);
        const decided = await fixture.postMessage(dm, author, "Ya visto", NOW);
        // The DM message: three reports, two with the same reason, the first at LATER
        await fixture.repo.createReport(inDm, r1, "harassment", LATER);
        await fixture.repo.createReport(inDm, r2, "spam", LATEST);
        await fixture.repo.createReport(inDm, r3, "harassment", LATEST);
        // The Event message: one report at NOW, so it goes first
        await fixture.repo.createReport(inEvent, r1, "spam", NOW);
        // A message whose only report is already decided: not in the list
        await fixture.repo.createReport(decided, r1, "other", NOW);
        await fixture.repo.decideReports(decided, admin, "dismissed", DECIDED_AT);

        const rows = await fixture.repo.listPendingReports();

        const authorView = { nick: "autora", email: await fixture.emailOf(author) };
        expect(rows).toEqual([
          {
            messageId: inEvent,
            chat: event.chat,
            author: authorView,
            reportCount: 1,
            firstReportedAt: NOW,
            reasons: ["spam"],
          },
          {
            messageId: inDm,
            chat: { kind: "dm" },
            author: authorView,
            reportCount: 3,
            firstReportedAt: LATER,
            reasons: ["harassment", "spam"],
          },
        ]);
      });

      it("is empty when there is no pending report", async () => {
        const fixture = createFixture();
        await dmWithMessage(fixture);

        expect(await fixture.repo.listPendingReports()).toEqual([]);
      });
    });
  });
}
