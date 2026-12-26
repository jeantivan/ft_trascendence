"use server";

// Server Action to report a message of a DM or of an Event chat (#156). The Admin decides
// in /admin/reports (#105); here only the report is made and the Admins are told.

import { notFound } from "next/navigation";
import { z } from "zod";
import { MessageReportReason } from "@/generated/prisma/enums";
import type { ChatActionResult } from "@/lib/events/chat-actions";
import { messageIdSchema } from "@/lib/events/schemas";
import { MESSAGE_REPORT_CREATED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { requireAuth } from "@/lib/permissions/require-auth";
import { prisma } from "@/lib/prisma";
import { PrismaMessageReportRepository } from "./message-report-repository";
import { readReportAccess } from "./report-access";

// Not exported: a "use server" file may only export async functions.
// messageIdSchema: the id comes as text (JSON has no BigInt) and leaves as a BigInt
const reportMessageSchema = z.object({
  messageId: messageIdSchema,
  reason: z.enum(MessageReportReason),
});

const OWN_MESSAGE = "No puedes denunciar tu propio mensaje";
// Same user, same message: the unique index answers (409, row 23 of #238)
const ALREADY_REPORTED = "Ya has denunciado este mensaje";
const INVALID_REASON = "Elige un motivo de la lista";

export async function reportMessageAction(input: {
  messageId: string;
  reason: string;
}): Promise<ChatActionResult<{ reportId: string }>> {
  // Outside any try/catch: requireAuth and notFound() end by throwing a Next signal
  const user = await requireAuth();
  const parsed = reportMessageSchema.safeParse(input);
  if (!parsed.success) {
    // A malformed id is not a mistake in the form: nothing to find
    if (parsed.error.issues.some((issue) => issue.path[0] === "messageId")) {
      notFound();
    }
    return { success: false, error: INVALID_REASON };
  }
  const { messageId } = parsed.data;
  // 404 for whoever cannot read the message: nobody learns it exists
  const access = await readReportAccess(messageId, user.id);
  if (access === "none") {
    notFound();
  }
  if (access === "own") {
    return { success: false, error: OWN_MESSAGE };
  }
  const repository = new PrismaMessageReportRepository(prisma);
  // Known limit (ADR 0004): the insert takes the reporter's row and the notices take the
  // Admins' rows afterwards, while deleting an account locks the user and every Admin first.
  // Both at the same instant can end in a deadlock (40P01): one of the two fails and is retried
  const result = await repository.createReport(messageId, user.id, parsed.data.reason, new Date(), async (tx, created) => {
    // Every Admin but the reporter (an Admin can be in a DM too). Ids only (I1)
    const admins = await tx.user.findMany({
      where: { roleGlobal: "admin", id: { not: user.id } },
      select: { id: true },
    });
    for (const admin of admins) {
      await notify(tx, {
        userId: admin.id,
        type: MESSAGE_REPORT_CREATED,
        payload: { reportId: created.reportId, messageId: messageId.toString() },
      });
    }
  });
  if (result.ok) {
    return { success: true, data: { reportId: result.reportId } };
  }
  switch (result.reason) {
    case "duplicate":
      return { success: false, error: ALREADY_REPORTED };
    case "message-not-found":
      // Withdrawn between the access check and the report
      notFound();
  }
}
