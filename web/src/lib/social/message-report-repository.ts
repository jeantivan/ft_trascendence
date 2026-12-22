import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { MessageReportReason } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { hasPrismaCode } from "@/lib/prisma-errors";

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
  // Each reason once, in the order it was first given
  reasons: MessageReportReason[];
};

// A message of the conversation, as the Admin sees it. deletedAt is set if the
// author, a Manager or the Admin withdrew it: the Admin still reads the body
export type ConversationMessage = {
  id: bigint;
  // null: the author deleted the account
  authorId: string | null;
  // null: the author deleted the account or has no nick yet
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
    // null: deleted account, or no nick yet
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
  // It does not exist, or it was withdrawn (deletedAt)
  | { ok: false; reason: "message-not-found" };

// What createReport gives its afterWrite, to tell the Admins (#156)
export type CreatedReport = { reportId: string };

// dismissed: nothing is withdrawn. resolved: the message is withdrawn (deletedAt)
export type ReportDecision = "dismissed" | "resolved";

export type DecideReportsResult =
  // reporterIds: who made the reports this call closed, to tell them the
  // decision (#156). It can include someone who reported after the Admin opened
  // the conversation. Without the reporters who deleted the account, so it can
  // be shorter than closedCount. In no fixed order
  | { ok: true; closedCount: number; reporterIds: string[] }
  // The message does not exist or never had a report
  | { ok: false; reason: "not-found" }
  // No pending report left: another Admin decided first (409, #238)
  | { ok: false; reason: "already-decided" };

// What a decision closed, for what the caller does in the same transaction
export type ClosedReports = {
  // As in DecideReportsResult
  reporterIds: string[];
  // Author of the reported message. null: deleted account
  authorId: string | null;
  chat: ReportedChat;
  // true only if this decision withdrew the message
  withdrawn: boolean;
};

// Reports on messages (#156). Only data: it does not know roles. The caller
// checks first that the reporter can see the message (PR B) or that the actor
// is an Admin, and writes the audit_log rows and notices with the tx the hooks
// get (#105). now is a parameter, not the clock, so the tests and the seed
// choose it
export interface MessageReportRepository {
  // afterWrite runs in the same transaction, only when the report was created:
  // if it throws, there is no report
  createReport(
    messageId: bigint,
    reporterId: string,
    reason: MessageReportReason,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, created: CreatedReport) => Promise<void>,
  ): Promise<CreateReportResult>;

  // Messages with at least one pending report, oldest first report first
  listPendingReports(): Promise<PendingReportRow[]>;

  // null: the message does not exist or has no pending report.
  // onRead runs in the same transaction, only when there is something to show:
  // if it throws, nothing is returned
  getReportedConversation(
    messageId: bigint,
    onRead?: (tx: Prisma.TransactionClient, conversation: ReportedConversation) => Promise<void>,
  ): Promise<ReportedConversation | null>;

  // Closes every pending report of the message in one transaction. afterWrite
  // runs in it, only when something was closed: if it throws, nothing changes
  decideReports(
    messageId: bigint,
    adminId: string,
    decision: ReportDecision,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, closed: ClosedReports) => Promise<void>,
  ): Promise<DecideReportsResult>;
}

// What the views need of the Event of a chat
const CHAT_EVENT_SELECT = {
  id: true,
  title: true,
  orgId: true,
  organization: { select: { name: true } },
} as const;

type ChatEvent = { id: string; title: string; orgId: string; organization: { name: string } };

// A DM has no Event: the conversation's event is null
function toReportedChat(event: ChatEvent | null): ReportedChat {
  if (event === null) {
    return { kind: "dm" };
  }
  return {
    kind: "event",
    eventId: event.id,
    eventTitle: event.title,
    orgId: event.orgId,
    orgName: event.organization.name,
  };
}

// The production MessageReportRepository, on Postgres
export class PrismaMessageReportRepository implements MessageReportRepository {
  // The client comes in from outside, like the other repositories: a test can pass its own
  constructor(private readonly db: PrismaClient = prisma) {}

  async createReport(
    messageId: bigint,
    reporterId: string,
    reason: MessageReportReason,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, created: CreatedReport) => Promise<void>,
  ): Promise<CreateReportResult> {
    // No search for an earlier report before the insert: the unique index
    // decides, so two clicks at the same time give one report and one duplicate (#238).
    // The P2002 is caught outside the transaction: after a failed insert Postgres
    // accepts nothing more in it, and the rollback has already happened.
    // Known limit (#238): a message deleted between the read and the insert
    // throws P2003 (foreign key), a 500; one withdrawn meanwhile still gets the report.
    try {
      return await this.db.$transaction(async (tx): Promise<CreateReportResult> => {
        const message = await tx.message.findUnique({ where: { id: messageId }, select: { deletedAt: true } });
        if (message === null || message.deletedAt !== null) {
          return { ok: false, reason: "message-not-found" };
        }
        const report = await tx.messageReport.create({
          data: { messageId, reporterId, reason, createdAt: now },
          select: { id: true },
        });
        if (afterWrite) {
          await afterWrite(tx, { reportId: report.id });
        }
        return { ok: true, reportId: report.id };
      });
    } catch (error) {
      if (hasPrismaCode(error, "P2002")) {
        return { ok: false, reason: "duplicate" };
      }
      throw error;
    }
  }

  // Known limit: no pagination; the pending list of the demo is short
  async listPendingReports(): Promise<PendingReportRow[]> {
    const pending = await this.db.messageReport.findMany({
      where: { status: "pending" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        reason: true,
        createdAt: true,
        message: {
          select: {
            id: true,
            author: { select: { nick: true, email: true } },
            conversation: { select: { event: { select: CHAT_EVENT_SELECT } } },
          },
        },
      },
    });
    // One row per message. A Map keeps the order rows were added: the reports
    // come oldest first, so the rows go by their first report
    const rows = new Map<bigint, PendingReportRow>();
    for (const report of pending) {
      const row = rows.get(report.message.id);
      if (row !== undefined) {
        row.reportCount++;
        if (!row.reasons.includes(report.reason)) {
          row.reasons.push(report.reason);
        }
        continue;
      }
      rows.set(report.message.id, {
        messageId: report.message.id,
        chat: toReportedChat(report.message.conversation.event),
        author: report.message.author,
        reportCount: 1,
        firstReportedAt: report.createdAt,
        reasons: [report.reason],
      });
    }
    return [...rows.values()];
  }

  async getReportedConversation(
    messageId: bigint,
    onRead?: (tx: Prisma.TransactionClient, conversation: ReportedConversation) => Promise<void>,
  ): Promise<ReportedConversation | null> {
    return this.db.$transaction(async (tx) => {
      const conversation = await this.readReportedConversation(tx, messageId);
      if (conversation !== null) {
        await onRead?.(tx, conversation);
      }
      return conversation;
    });
  }

  private async readReportedConversation(
    tx: Prisma.TransactionClient,
    messageId: bigint,
  ): Promise<ReportedConversation | null> {
    const reported = await tx.message.findUnique({
      where: { id: messageId },
      select: {
        conversation: { select: { id: true, event: { select: CHAT_EVENT_SELECT } } },
        reports: {
          where: { status: "pending" },
          orderBy: { createdAt: "asc" },
          select: { reporterId: true, reason: true, createdAt: true, reporter: { select: { nick: true } } },
        },
      },
    });
    if (reported === null || reported.reports.length === 0) {
      return null;
    }
    // Every message of the conversation, oldest first (the bigserial id grows)
    const messages = await tx.message.findMany({
      where: { conversationId: reported.conversation.id },
      orderBy: { id: "asc" },
      select: {
        id: true,
        authorId: true,
        body: true,
        createdAt: true,
        deletedAt: true,
        author: { select: { nick: true } },
      },
    });
    return {
      messageId,
      chat: toReportedChat(reported.conversation.event),
      reports: reported.reports.map((report) => ({
        reporterId: report.reporterId,
        reporterNick: report.reporter?.nick ?? null,
        reason: report.reason,
        createdAt: report.createdAt,
      })),
      messages: messages.map((message) => ({
        id: message.id,
        authorId: message.authorId,
        authorNick: message.author?.nick ?? null,
        body: message.body,
        createdAt: message.createdAt,
        deletedAt: message.deletedAt,
      })),
    };
  }

  async decideReports(
    messageId: bigint,
    adminId: string,
    decision: ReportDecision,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, closed: ClosedReports) => Promise<void>,
  ): Promise<DecideReportsResult> {
    return this.db.$transaction(async (tx): Promise<DecideReportsResult> => {
      const total = await tx.messageReport.count({ where: { messageId } });
      if (total === 0) {
        return { ok: false, reason: "not-found" };
      }
      // Users first (ADR 0004). Account deletion locks the user row (and every Admin) and then
      // detaches it from its reports and messages (SetNull); the UPDATE writes resolved_by_id
      // and the notices below need those user rows. So the reporters, the author and the deciding
      // Admin are locked here, in id order, before any report or message row.
      // Known limit: a report made after this read has its reporter unlocked
      const pending = await tx.messageReport.findMany({
        where: { messageId, status: "pending" },
        select: { reporterId: true },
      });
      const message = await tx.message.findUnique({ where: { id: messageId }, select: { authorId: true } });
      const userIds = new Set<string>([adminId]);
      for (const report of pending) if (report.reporterId !== null) userIds.add(report.reporterId);
      if (message?.authorId) userIds.add(message.authorId);
      await tx.$queryRaw`SELECT id FROM users WHERE id = ANY(${[...userIds]}::uuid[]) ORDER BY id FOR KEY SHARE`;
      // Conditional update (#238): only rows still pending. If two Admins decide
      // at once, the second waits for the first one's row locks, reads the
      // rows again, finds none pending and gets already-decided.
      // AndReturn: the same UPDATE gives back the rows it changed, so the
      // reporters returned are exactly the reports closed, a late one included
      const closed = await tx.messageReport.updateManyAndReturn({
        where: { messageId, status: "pending" },
        data: { status: decision, resolvedAt: now, resolvedById: adminId },
        select: { reporterId: true },
      });
      if (closed.length === 0) {
        return { ok: false, reason: "already-decided" };
      }
      let withdrawn = false;
      if (decision === "resolved") {
        // Only if not withdrawn yet: an earlier deletedAt stays
        const { count } = await tx.message.updateMany({
          where: { id: messageId, deletedAt: null },
          data: { deletedAt: now },
        });
        withdrawn = count > 0;
      }
      // A deleted account (reporterId null) has no one to tell
      const reporterIds: string[] = [];
      for (const report of closed) {
        if (report.reporterId !== null) {
          reporterIds.push(report.reporterId);
        }
      }
      if (afterWrite) {
        const message = await tx.message.findUniqueOrThrow({
          where: { id: messageId },
          select: { authorId: true, conversation: { select: { event: { select: CHAT_EVENT_SELECT } } } },
        });
        await afterWrite(tx, {
          reporterIds,
          authorId: message.authorId,
          chat: toReportedChat(message.conversation.event),
          withdrawn,
        });
      }
      return { ok: true, closedCount: closed.length, reporterIds };
    });
  }
}
