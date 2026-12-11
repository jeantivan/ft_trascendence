import type { Prisma } from "@/generated/prisma/client";

// Whether a message of the Event's chat has a pending report (#156). An Event
// with one cannot be deleted; decided reports do not block. Two callers (#352):
// - deleteEvent (#327), inside its own transaction, before the delete. It returns
//   pending-reports: a Server Action has no HTTP status.
// - getEventPage, with the root client, outside any transaction: only to show the
//   warning on "Borrar Event" early. deleteEvent asks again.
// db: a transaction or the root client (it has every method a transaction has).
// Known limit (#238): a report created between this check and the delete is
// removed with the chat by the cascade.
export async function hasPendingReports(
  db: Prisma.TransactionClient,
  eventId: string,
): Promise<boolean> {
  const report = await db.messageReport.findFirst({
    where: { status: "pending", message: { conversation: { eventId } } },
    select: { id: true },
  });
  return report !== null;
}
