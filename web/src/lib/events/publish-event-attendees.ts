// Live number of approved Spot Requests of an Event (#329, #336).
// Call it inside the transaction that changes a Spot Request, after the change: the
// Event row is locked there (lockEvent), so the announcements leave in the same order
// as the changes and the last one always carries the current number.
// Every member of the club may see the number, never the names (matrix #2): the
// payload carries ids and the number only. The number is an exception to ADR 0001
// ("events only carry ids"), added in #336: a count every member may see, not personal data.
// Known limit: deleting the account of an admitted Athlete removes their Spot Request
// (Cascade) without going through here, so no announcement leaves. The number is right
// again with the next announcement of that Event or when the page is reloaded.

import type { Prisma } from "@/generated/prisma/client";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";

export async function publishEventAttendees(
  tx: Prisma.TransactionClient,
  orgId: string,
  eventId: string,
): Promise<void> {
  const approvedCount = await tx.spotRequest.count({
    where: { eventId, status: "approved", event: { orgId } },
  });
  await publish(tx, EVENT_ATTENDEES_CHANNEL, { orgId, eventId, approvedCount });
}
