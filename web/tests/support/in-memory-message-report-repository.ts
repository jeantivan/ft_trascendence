import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { MessageReportReason, MessageReportStatus } from "@/generated/prisma/enums";
import type {
  ClosedReports,
  CreatedReport,
  CreateReportResult,
  DecideReportsResult,
  MessageReportRepository,
  PendingReportRow,
  ReportDecision,
  ReportedChat,
  ReportedConversation,
} from "@/lib/social/message-report-repository";
import { normalizeId } from "@/lib/org/schemas";
import type { StoredDecision } from "./message-report-repository-contract";

// A message as stored: like a row of the messages table
interface StoredMessage {
  id: bigint;
  conversationId: string;
  authorId: string | null;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
}

// A report as stored: like a row of the message_reports table
interface StoredReport {
  id: string;
  messageId: bigint;
  reporterId: string | null;
  reason: MessageReportReason;
  status: MessageReportStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedById: string | null;
}

// There is no database here: the hooks get a tx they must not use
const NO_TX = {} as Prisma.TransactionClient;

// MessageReportRepository for tests, without a database. Same rules as the
// Prisma one: both run the same contract (message-report-repository-contract.ts)
export class InMemoryMessageReportRepository implements MessageReportRepository {
  // Users by id: only what the Admin's views show
  private users = new Map<string, { nick: string | null; email: string }>();
  // What the views show of each conversation, by id
  private conversations = new Map<string, ReportedChat>();
  // Messages by id. Ids grow like the bigserial of messages
  private messages = new Map<bigint, StoredMessage>();
  private nextMessageId = BigInt(1);
  private reports: StoredReport[] = [];

  // For the tests only: in production the users come from sign-up
  addUser(nick: string): string {
    const id = randomUUID();
    this.users.set(id, { nick, email: `${id}@example.com` });
    return id;
  }

  // For the tests only
  emailOf(userId: string): string {
    return this.users.get(normalizeId(userId))?.email ?? "";
  }

  // For the tests only: in production DMs come from Contacts (#155)
  addDm(): string {
    const id = randomUUID();
    this.conversations.set(id, { kind: "dm" });
    return id;
  }

  // For the tests only: in production Event chats come with the Event (#231).
  // The Event and club exist only as the names the views show
  addEventChat(): { conversationId: string; chat: ReportedChat } {
    const conversationId = randomUUID();
    const chat: ReportedChat = {
      kind: "event",
      eventId: randomUUID(),
      eventTitle: "Rodaje del domingo",
      orgId: randomUUID(),
      orgName: "Club de prueba",
    };
    this.conversations.set(conversationId, chat);
    return { conversationId, chat };
  }

  // For the tests only: in production messages come from the chat (#155, #329)
  addMessage(conversationId: string, authorId: string, body: string, at: Date): bigint {
    const id = this.nextMessageId;
    this.nextMessageId = this.nextMessageId + BigInt(1);
    this.messages.set(id, {
      id,
      conversationId: normalizeId(conversationId),
      authorId: normalizeId(authorId),
      body,
      createdAt: at,
      deletedAt: null,
    });
    return id;
  }

  // For the tests only: the author or a Manager withdraws the message
  withdrawMessage(messageId: bigint, at: Date): void {
    const message = this.messages.get(messageId);
    if (message) {
      message.deletedAt = at;
    }
  }

  // For the tests only: the decision fields of each report of the message, by reporterId
  readReports(messageId: bigint): StoredDecision[] {
    const rows: StoredDecision[] = [];
    for (const report of this.reports) {
      if (report.messageId === messageId) {
        rows.push({
          reporterId: report.reporterId,
          status: report.status,
          resolvedAt: report.resolvedAt,
          resolvedById: report.resolvedById,
        });
      }
    }
    return rows.sort((a, b) => String(a.reporterId).localeCompare(String(b.reporterId)));
  }

  // For the tests only
  readMessageDeletedAt(messageId: bigint): Date | null {
    return this.messages.get(messageId)?.deletedAt ?? null;
  }

  async createReport(
    messageId: bigint,
    reporterId: string,
    reason: MessageReportReason,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, created: CreatedReport) => Promise<void>,
  ): Promise<CreateReportResult> {
    reporterId = normalizeId(reporterId);
    const message = this.messages.get(messageId);
    if (message === undefined || message.deletedAt !== null) {
      return { ok: false, reason: "message-not-found" };
    }
    // Like the unique index (message_id, reporter_id)
    for (const report of this.reports) {
      if (report.messageId === messageId && report.reporterId === reporterId) {
        return { ok: false, reason: "duplicate" };
      }
    }
    const id = randomUUID();
    this.reports.push({
      id,
      messageId,
      reporterId,
      reason,
      status: "pending",
      createdAt: now,
      resolvedAt: null,
      resolvedById: null,
    });
    if (afterWrite) {
      try {
        await afterWrite(NO_TX, { reportId: id });
      } catch (error) {
        // Like a rollback: the report just pushed goes away
        this.reports.pop();
        throw error;
      }
    }
    return { ok: true, reportId: id };
  }

  async listPendingReports(): Promise<PendingReportRow[]> {
    const pending = this.reports
      .filter((report) => report.status === "pending")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    // One row per message. A Map keeps the order rows were added: the reports go
    // oldest first, so the rows go by their first report
    const rows = new Map<bigint, PendingReportRow>();
    for (const report of pending) {
      const row = rows.get(report.messageId);
      if (row !== undefined) {
        row.reportCount++;
        if (!row.reasons.includes(report.reason)) {
          row.reasons.push(report.reason);
        }
        continue;
      }
      const message = this.messages.get(report.messageId);
      if (!message) {
        continue;
      }
      const author = message.authorId === null ? undefined : this.users.get(message.authorId);
      rows.set(report.messageId, {
        messageId: report.messageId,
        chat: this.conversations.get(message.conversationId) ?? { kind: "dm" },
        author: author === undefined ? null : { nick: author.nick, email: author.email },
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
    const reported = this.messages.get(messageId);
    if (!reported) {
      return null;
    }
    const pending = this.reports
      .filter((report) => report.messageId === messageId && report.status === "pending")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (pending.length === 0) {
      return null;
    }
    const reports = pending.map((report) => ({
      reporterId: report.reporterId,
      reporterNick: this.nickOf(report.reporterId),
      reason: report.reason,
      createdAt: report.createdAt,
    }));
    // Every message of the conversation, oldest first (ids grow like the bigserial)
    const messages = [...this.messages.values()]
      .filter((message) => message.conversationId === reported.conversationId)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((message) => ({
        id: message.id,
        authorId: message.authorId,
        authorNick: this.nickOf(message.authorId),
        body: message.body,
        createdAt: message.createdAt,
        deletedAt: message.deletedAt,
      }));
    const chat = this.conversations.get(reported.conversationId) ?? { kind: "dm" };
    const conversation = { messageId, chat, reports, messages };
    await onRead?.(NO_TX, conversation);
    return conversation;
  }

  private nickOf(userId: string | null): string | null {
    if (userId === null) {
      return null;
    }
    return this.users.get(userId)?.nick ?? null;
  }

  async decideReports(
    messageId: bigint,
    adminId: string,
    decision: ReportDecision,
    now: Date,
    afterWrite?: (tx: Prisma.TransactionClient, closed: ClosedReports) => Promise<void>,
  ): Promise<DecideReportsResult> {
    adminId = normalizeId(adminId);
    const ofMessage = this.reports.filter((report) => report.messageId === messageId);
    if (ofMessage.length === 0) {
      return { ok: false, reason: "not-found" };
    }
    // To undo the decision if afterWrite fails, like a rollback
    const before = ofMessage.map((report) => ({ ...report }));
    let closedCount = 0;
    const reporterIds: string[] = [];
    for (const report of ofMessage) {
      if (report.status === "pending") {
        report.status = decision;
        report.resolvedAt = now;
        report.resolvedById = adminId;
        closedCount++;
        // A deleted account has no one to tell
        if (report.reporterId !== null) {
          reporterIds.push(report.reporterId);
        }
      }
    }
    if (closedCount === 0) {
      return { ok: false, reason: "already-decided" };
    }
    // Only if not withdrawn yet: an earlier deletedAt stays
    const message = this.messages.get(messageId);
    const withdrawn = decision === "resolved" && message !== undefined && message.deletedAt === null;
    if (withdrawn) {
      message.deletedAt = now;
    }
    if (afterWrite && message) {
      try {
        await afterWrite(NO_TX, {
          reporterIds,
          authorId: message.authorId,
          chat: this.conversations.get(message.conversationId) ?? { kind: "dm" },
          withdrawn,
        });
      } catch (error) {
        ofMessage.forEach((report, index) => Object.assign(report, before[index]));
        if (withdrawn) {
          message.deletedAt = null;
        }
        throw error;
      }
    }
    return { ok: true, closedCount, reporterIds };
  }
}
