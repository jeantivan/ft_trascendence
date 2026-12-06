// Live number of approved Spot Requests of an Event (#329, #336).
// Call it inside the transaction that changes a Spot Request, after the change: the
// Event row is locked there (lockEvent), so the announcements leave in the same order
// as the changes and the last one always carries the current number.
// Every member of the club may see the number, never the names (matrix #2): the
// payload carries ids and the number only (ADR 0001).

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
