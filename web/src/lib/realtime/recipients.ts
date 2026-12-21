// Decides whether an SSE stream gets an event (ADR 0001).

import { isDbId } from "@/lib/permissions/is-db-id";
import { prisma } from "@/lib/prisma";
import {
  ANALYTICS_UPDATED_CHANNEL,
  EVENT_ATTENDEES_CHANNEL,
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import type { CanReceive, RealtimeEvent } from "@/lib/realtime/hub";

function isValidDbId(value: unknown): value is string {
  return typeof value === "string" && isDbId(value);
}

function allowIds(rawIds: readonly string[]): CanReceive {
  const ids = new Set(rawIds);
  return (userId) => ids.has(userId);
}

// Who gets an event, looked up in the database when it is delivered (ADR 0001), so
// someone who left the club or was blocked meanwhile no longer gets it. Called once
// per event, not once per open stream: the answer is then checked for each stream.
// A channel without a rule here reaches nobody, so a new channel never leaks by default.
export async function resolveRecipients(event: RealtimeEvent): Promise<CanReceive> {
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
    case EVENT_MESSAGE_CREATED_CHANNEL:
    case EVENT_MESSAGE_DELETED_CHANNEL: {
      // Current members of the club who are its Managers, or Athletes admitted to the
      // Event now (answer a of #147). Who withdrew reads the history but is not told live
      const { orgId, eventId } = event.payload;
      if (typeof orgId !== "string" || typeof eventId !== "string") {
        return () => false;
      }
      const members = await prisma.membership.findMany({
        where: {
          orgId,
          user: { blockedAt: null },
          OR: [
            { role: "manager" },
            {
              user: {
                conversationParticipants: { some: { removedAt: null, conversation: { eventId } } },
              },
            },
          ],
        },
        select: { userId: true },
      });
      const ids = new Set(members.map((member) => member.userId));
      return (userId) => ids.has(userId);
    }
    case ANALYTICS_UPDATED_CHANNEL: {
      // Only the target Athlete (if still an active member of the club) and the
      // club's current Managers, excluding blocked users. Never other Athletes or Admins.
      const { orgId, athleteId } = event.payload;
      if (!isValidDbId(orgId) || !isValidDbId(athleteId)) {
        return () => false;
      }
      const members = await prisma.membership.findMany({
        where: {
          orgId,
          user: { blockedAt: null },
          OR: [{ role: "manager" }, { userId: athleteId }],
        },
        select: { userId: true },
      });
      return allowIds(members.map((member) => member.userId));
    }
    case HEALTH_CONSENT_UPDATED_CHANNEL: {
      // Only the Athlete (if not blocked) and active Managers of clubs where the
      // user currently has role "athlete". Never other Athletes or Admins.
      const { athleteId } = event.payload;
      if (!isValidDbId(athleteId)) {
        return () => false;
      }
      const users = await prisma.user.findMany({
        where: {
          blockedAt: null,
          OR: [
            { id: athleteId },
            {
              memberships: {
                some: {
                  role: "manager",
                  organization: {
                    memberships: {
                      some: { userId: athleteId, role: "athlete" },
                    },
                  },
                },
              },
            },
          ],
        },
        select: { id: true },
      });
      return allowIds(users.map((user) => user.id));
    }
    default:
      return () => false;
  }
}
