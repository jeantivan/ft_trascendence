// Decides whether an SSE stream gets an event (ADR 0001).

import { prisma } from "@/lib/prisma";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { RealtimeEvent } from "@/lib/realtime/hub";

// The filter route.ts uses today: a notification only reaches its own user, and
// other channels reach everyone. resolveRecipients below replaces it (#336)
export function isRecipient(event: RealtimeEvent, userId: string) {
  if (event.channel === "notification") {
    return event.payload.userId === userId;
  }
  return true;
}

// Who gets an event, looked up in the database when it is delivered (ADR 0001), so
// someone who left the club or was blocked meanwhile no longer gets it. Called once
// per event, not once per open stream: the answer is then checked for each stream.
// A channel without a rule here reaches nobody, so a new channel never leaks by default.
export async function resolveRecipients(event: RealtimeEvent): Promise<(userId: string) => boolean> {
  switch (event.channel) {
    case "notification":
      return (userId) => event.payload.userId === userId;
    case "resync":
      return () => true;
    case EVENT_ATTENDEES_CHANNEL: {
      // The number is for every current member of the club, Manager or Athlete
      // (matrix #2); the Admin is not a member, so does not get it
      const orgId = event.payload.orgId;
      // An event without its club reaches nobody, instead of failing the query
      if (typeof orgId !== "string") {
        return () => false;
      }
      const members = await prisma.membership.findMany({
        where: { orgId, user: { blockedAt: null } },
        select: { userId: true },
      });
      const ids = new Set(members.map((member) => member.userId));
      return (userId) => ids.has(userId);
    }
    default:
      return () => false;
  }
}
