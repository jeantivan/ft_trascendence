import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { ReportedConversation } from "@/lib/social/message-report-repository";
import { formatDate } from "./format";
import { chatLabel, reasonLabel } from "./report-labels";

// What the Admin reads when opening a report (#105, ADR 0003): who reported and why, and the
// whole conversation, oldest first, with the reported message marked. A withdrawn message
// shows its body too: the Admin needs it to judge
export function ReportedConversationView({ conversation }: { conversation: ReportedConversation }) {
  const reportedId = conversation.messageId;
  // The sanction beyond withdrawing is blocking the account: its page has the button
  const author = conversation.messages.find((message) => message.id === reportedId);
  return (
    <div className="flex flex-col gap-6">
      <Card as="section" aria-labelledby="report-info" className="flex flex-col gap-3">
        <h2 id="report-info" className="wrap-anywhere font-heading text-xl font-semibold">
          {chatLabel(conversation.chat)}
        </h2>
        <ul className="flex flex-col gap-1 text-sm">
          {conversation.reports.map((report, index) => (
            <li key={index} className="flex flex-wrap items-center gap-2">
              <span className="wrap-anywhere">{report.reporterNick ?? <span className="text-text-secondary">Sin nick o cuenta borrada</span>}</span>
              <Badge variant="neutral">{reasonLabel(report.reason)}</Badge>
              <span className="text-text-secondary">{formatDate(report.createdAt)}</span>
            </li>
          ))}
        </ul>
        {author?.authorId && (
          <Link href={`/admin/accounts/${author.authorId}`} className="text-sm underline">
            Ver la cuenta de quien lo escribió, para bloquearla si hace falta
          </Link>
        )}
      </Card>

      <Card as="section" aria-labelledby="report-conversation" className="flex flex-col gap-3">
        <h2 id="report-conversation" className="font-heading text-xl font-semibold">
          Conversación
        </h2>
        <ol className="flex flex-col gap-2">
          {conversation.messages.map((message) => (
            <li
              key={message.id.toString()}
              aria-current={message.id === reportedId ? "true" : undefined}
              className={`rounded border p-3 text-sm ${
                message.id === reportedId ? "border-rpe-max bg-rpe-max/12" : "border-border-subtle"
              }`}
            >
              <p className="flex flex-wrap items-center gap-2 text-text-secondary">
                <span className="wrap-anywhere font-medium text-text-primary">
                  {message.authorNick ?? "Sin nick o cuenta borrada"}
                </span>
                <span>{formatDate(message.createdAt)}</span>
                {message.id === reportedId && <Badge variant="destructive">Denunciado</Badge>}
                {message.deletedAt && <Badge variant="warning">Retirado</Badge>}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
