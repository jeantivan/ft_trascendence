import type { Prisma } from "@/generated/prisma/client";

// Whether a message of the Event's chat has a pending report (#156). An Event
// with one cannot be deleted; decided reports do not block. Deleting an Event
// (#327) calls this inside its own transaction, before the delete, and returns
// pending-reports (#352): a Server Action has no HTTP status.
// Known limit (#238): a report created between this check and the delete is
// removed with the chat by the cascade.
export async function hasPendingReports(
  tx: Prisma.TransactionClient,
  eventId: string,
): Promise<boolean> {
  const report = await tx.messageReport.findFirst({
    where: { status: "pending", message: { conversation: { eventId } } },
    select: { id: true },
  });
  return report !== null;
}
