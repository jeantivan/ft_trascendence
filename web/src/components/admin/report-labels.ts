import type { MessageReportReason } from "@/generated/prisma/enums";
import type { ReportedChat } from "@/lib/social/message-report-repository";

// How the Admin panel (#105) writes the reason of a report and where the message was written.
// One label per reason: a new reason in the schema makes tsc ask for its label
const REASON_LABELS: Record<MessageReportReason, string> = {
  harassment: "Acoso",
  spam: "Spam",
  inappropriate: "Contenido inapropiado",
  other: "Otro",
};

export function reasonLabel(reason: MessageReportReason): string {
  return REASON_LABELS[reason];
}

export function chatLabel(chat: ReportedChat): string {
  return chat.kind === "dm" ? "Mensaje privado" : `${chat.eventTitle} · ${chat.orgName}`;
}
