import type { MessageReportReason } from "@/generated/prisma/enums";

// Where a reported message was written: a DM, or the chat of an Event
export type ReportedChat =
  | { kind: "dm" }
  | { kind: "event"; eventId: string; eventTitle: string; orgId: string; orgName: string };

// One row of the Admin's pending list (#105): one per message, not per report.
// Who reported is not here; only getReportedConversation shows it
export type PendingReportRow = {
  messageId: bigint;
  chat: ReportedChat;
  // null: the author deleted the account. nick is null until the user sets one
  author: { nick: string | null; email: string } | null;
  // Pending reports of this message
  reportCount: number;
  firstReportedAt: Date;
  // Each reason once, in no fixed order
  reasons: MessageReportReason[];
};

// A message of the conversation, as the Admin sees it. deletedAt is set if the
// author, a Manager or the Admin withdrew it: the Admin still reads the body
export type ConversationMessage = {
  id: bigint;
  // null: the author deleted the account
  authorNick: string | null;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
};

// What the Admin opens from the list: the whole conversation of the reported
// message (matrix #2) and every pending report on it
export type ReportedConversation = {
  messageId: bigint;
  chat: ReportedChat;
  reports: {
    // null: the reporter deleted the account
    reporterId: string | null;
    reporterNick: string | null;
    reason: MessageReportReason;
    createdAt: Date;
  }[];
  // Oldest first
  messages: ConversationMessage[];
};

export type CreateReportResult =
  | { ok: true; reportId: string }
  // This user already reported this message: 409 (#238)
  | { ok: false; reason: "duplicate" }
  | { ok: false; reason: "message-not-found" };

// dismissed: nothing is withdrawn. resolved: the message is withdrawn (deletedAt)
export type ReportDecision = "dismissed" | "resolved";

export type DecideReportsResult =
  | { ok: true; closedCount: number }
  // The message does not exist or never had a report
  | { ok: false; reason: "not-found" }
  // No pending report left: another Admin decided first (409, #238)
  | { ok: false; reason: "already-decided" };

// Reports on messages (#156). Only data: it does not know roles. The caller
// checks first that the reporter can see the message (PR B) or that the actor
// is an Admin and writes the audit_log row (#105). now is a parameter, not the
// clock, so the tests and the seed choose it
export interface MessageReportRepository {
  createReport(
    messageId: bigint,
    reporterId: string,
    reason: MessageReportReason,
    now: Date,
  ): Promise<CreateReportResult>;

  // Messages with at least one pending report, oldest first report first
  listPendingReports(): Promise<PendingReportRow[]>;

  // null: the message does not exist or has no pending report
  getReportedConversation(messageId: bigint): Promise<ReportedConversation | null>;

  // Closes every pending report of the message in one transaction
  decideReports(
    messageId: bigint,
    adminId: string,
    decision: ReportDecision,
    now: Date,
  ): Promise<DecideReportsResult>;
}
