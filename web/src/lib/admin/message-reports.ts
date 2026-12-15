import { recordAdminAction } from "@/lib/gdpr/record-admin-action";
import {
  MESSAGE_REPORT_DISMISSED,
  MESSAGE_REPORT_RESOLVED,
  MESSAGE_WITHDRAWN,
} from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { EVENT_MESSAGE_DELETED_CHANNEL } from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";
import type {
  DecideReportsResult,
  MessageReportRepository,
  PendingReportRow,
  ReportDecision,
  ReportedConversation,
} from "@/lib/social/message-report-repository";

// Reported messages in the Admin panel (#105, parent #50). Callers check the Admin first
// (requireAdmin): these functions trust the adminId they get. The repository only moves
// data; the audit rows and the notices are written here, with the transaction its hooks
// give, so a failure in any of them undoes the read or the decision (ADR 0003: only an
// Admin reads, and never without a trace).

// Largest bigint Postgres stores: a longer id would make the query throw, a 500
const MAX_MESSAGE_ID = BigInt("9223372036854775807");

// The id arrives as text (a route segment or a form field). null: it cannot be a message id
function parseMessageId(raw: string): bigint | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = BigInt(raw);
  return id <= MAX_MESSAGE_ID ? id : null;
}

export async function listMessageReports(repository: MessageReportRepository): Promise<PendingReportRow[]> {
  return repository.listPendingReports();
}

// Opening a report shows the whole conversation, so the Admin reads what every author in it
// wrote: one read row per author who still has an account, in the same transaction as the
// read. Ids only. null: the message does not exist or no report is pending
export async function openReportedConversation(
  repository: MessageReportRepository,
  { adminId, messageId }: { adminId: string; messageId: string },
): Promise<ReportedConversation | null> {
  const id = parseMessageId(messageId);
  if (id === null) return null;
  return repository.getReportedConversation(id, async (tx, conversation) => {
    const authorIds = new Set<string>();
    for (const message of conversation.messages) {
      if (message.authorId !== null) authorIds.add(message.authorId);
    }
    for (const authorId of authorIds) {
      await recordAdminAction(tx, {
        adminId,
        action: "read",
        resource: "message",
        subjectId: authorId,
        resourceId: conversation.messageId.toString(),
      });
    }
  });
}

// Closes every pending report of a message. resolved withdraws the message. The audit row and
// the notices go in the repository's transaction: the reporters are told the decision, and
// the author too when this decision withdrew the message (Terms 7 and 8: a restriction is
// communicated). Payloads carry the message id only: the texts are fixed per type
export async function decideMessageReports(
  repository: MessageReportRepository,
  {
    adminId,
    messageId,
    decision,
    now = new Date(),
  }: { adminId: string; messageId: string; decision: ReportDecision; now?: Date },
): Promise<DecideReportsResult> {
  const id = parseMessageId(messageId);
  if (id === null) return { ok: false, reason: "not-found" };
  return repository.decideReports(id, adminId, decision, now, async (tx, closed) => {
    await recordAdminAction(tx, {
      adminId,
      // delete: this decision withdrew it. update: the reports closed and the message stayed
      action: closed.withdrawn ? "delete" : "update",
      resource: "message",
      subjectId: closed.authorId,
      resourceId: id.toString(),
    });
    const reporterType = decision === "resolved" ? MESSAGE_REPORT_RESOLVED : MESSAGE_REPORT_DISMISSED;
    for (const userId of closed.reporterIds) {
      await notify(tx, { userId, type: reporterType, payload: { messageId: id.toString() } });
    }
    if (closed.withdrawn && closed.authorId !== null) {
      await notify(tx, { userId: closed.authorId, type: MESSAGE_WITHDRAWN, payload: { messageId: id.toString() } });
    }
    // The open chats of the Event still show the text until they reload (#337): same notice as
    // when a Manager deletes it, ids only, in this transaction so a rollback announces nothing.
    // A DM has no live notice
    if (closed.withdrawn && closed.chat.kind === "event") {
      await publish(tx, EVENT_MESSAGE_DELETED_CHANNEL, {
        orgId: closed.chat.orgId,
        eventId: closed.chat.eventId,
        messageId: id.toString(),
      });
    }
  });
}
