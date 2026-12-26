// Tells a user's Contacts that they went online or offline (#370). recipients.ts looks up
// who gets it when it is delivered. The payload is { userId, online }: like the number of
// attendees (#336), "online" is an exception to "only ids" (ADR 0001), as there is no
// content to ask for and only accepted Contacts receive it.

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PRESENCE_CHANNEL } from "@/lib/realtime/channels";
import { isOnline } from "@/lib/realtime/presence";
import { publish } from "@/lib/realtime/publish";

// The user opened their first tab or closed the last one (trackConnection). Whoever hides
// their status is not announced, not even when they leave.
// Never throws: the SSE stream must work even if this fails. Known limit: the Contacts
// then see the old status until the next change or until they load the list again. The
// same if the user comes back, or shows their status again, in the very instant the
// offline delay ends: the two notices may cross.
export async function announceConnectionChange(userId: string): Promise<void> {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { showOnline: true } });
    if (user === null || !user.showOnline) {
      return;
    }
    // Read now and not before the query: if the user came back meanwhile, this says so
    await publish(prisma, PRESENCE_CHANNEL, { userId, online: isOnline(userId) });
  } catch (error) {
    console.error("Online status not announced:", error instanceof Error ? error.message : error);
  }
}

// The user changed "show online" in /settings: call it in the transaction that writes it.
// With no tab open there is nothing to tell, the Contacts already see them offline
export async function announceShowOnlineChange(
  tx: Prisma.TransactionClient,
  userId: string,
  showOnline: boolean,
): Promise<void> {
  if (isOnline(userId)) {
    await publish(tx, PRESENCE_CHANNEL, { userId, online: showOnline });
  }
}
