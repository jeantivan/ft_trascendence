// What a tab missed while its SSE stream was down, from the Last-Event-ID the browser
// sends when it reconnects (#370, ADR 0001).

import { prisma } from "@/lib/prisma";
import { DM_MESSAGE_CREATED_CHANNEL } from "@/lib/realtime/channels";
import type { RealtimeEvent } from "@/lib/realtime/hub";

// Missing more than this, the tab is told "resync" instead: it asks once for everything
export const MAX_REPLAYED_EVENTS = 100;

// The last message and the last notification a tab got: "<message id>-<notification id>"
export type Cursor = { messageId: bigint; notificationId: bigint };

// Up to 18 digits always fit in a Postgres bigint
const ID = /^\d{1,18}$/;

const NONE = BigInt(0);
const later = (a: bigint, b: bigint) => (a > b ? a : b);
const earlier = (a: bigint, b: bigint) => (a < b ? a : b);

export function formatCursor({ messageId, notificationId }: Cursor): string {
  return `${messageId}-${notificationId}`;
}

// null if it is not a cursor: the header comes from the client, so it can be anything
export function parseCursor(value: string | null): Cursor | null {
  const parts = value?.split("-") ?? [];
  if (parts.length !== 2 || !parts.every((part) => ID.test(part))) {
    return null;
  }
  return { messageId: BigInt(parts[0]), notificationId: BigInt(parts[1]) };
}

// The cursor after sending this event, or null if the event is not one that is replayed.
// Never backwards: an id can be committed after a higher one (ADR 0001)
export function advanceCursor(cursor: Cursor, { channel, payload }: RealtimeEvent): Cursor | null {
  if (channel === "notification" && ID.test(String(payload.notificationId))) {
    return { ...cursor, notificationId: later(cursor.notificationId, BigInt(String(payload.notificationId))) };
  }
  if (channel === DM_MESSAGE_CREATED_CHANNEL && ID.test(String(payload.messageId))) {
    return { ...cursor, messageId: later(cursor.messageId, BigInt(String(payload.messageId))) };
  }
  return null;
}

// The same for an event found by the lookup and for the one announced live
export function eventKey({ channel, payload }: RealtimeEvent) {
  return `${channel} ${payload.messageId ?? payload.notificationId}`;
}

// from: where the tab was. events: what it missed, messages first, each kind by id. The stream starts at the
// cursor it has after sending them. tooMany: they are not sent, and from is already now
export type Missed = { from: Cursor; events: RealtimeEvent[]; tooMany: boolean };

// Only what is this user's, looked up now like recipients.ts does for a live event: a DM
// whose Contact is gone (removedAt) brings nothing. Without a cursor (a new tab) nothing
// is missed. Known limit: a message committed after one with a higher id that the tab
// already got is not found here; the tab asks again for what it shows when it reconnects
export async function findMissed(userId: string, cursor: Cursor | null): Promise<Missed> {
  const [lastMessage, lastNotification] = await Promise.all([
    prisma.message.aggregate({
      where: { conversation: { kind: "dm", participants: { some: { userId } } } },
      _max: { id: true },
    }),
    prisma.notification.aggregate({ where: { userId }, _max: { id: true } }),
  ]);
  const now = { messageId: lastMessage._max.id ?? NONE, notificationId: lastNotification._max.id ?? NONE };
  if (cursor === null) {
    return { from: now, events: [], tooMany: false };
  }
  // A cursor ahead of the database (invented, or from before it was reset) counts as now,
  // or it would hide everything that comes until the ids reach it
  const from = {
    messageId: earlier(cursor.messageId, now.messageId),
    notificationId: earlier(cursor.notificationId, now.notificationId),
  };
  const [messages, notifications] = await Promise.all([
    prisma.message.findMany({
      where: {
        id: { gt: from.messageId },
        deletedAt: null,
        conversation: { kind: "dm", participants: { some: { userId, removedAt: null } } },
      },
      orderBy: { id: "asc" },
      take: MAX_REPLAYED_EVENTS + 1,
      select: { id: true, conversationId: true },
    }),
    prisma.notification.findMany({
      where: { userId, id: { gt: from.notificationId } },
      orderBy: { id: "asc" },
      take: MAX_REPLAYED_EVENTS + 1,
      select: { id: true },
    }),
  ]);
  if (messages.length + notifications.length > MAX_REPLAYED_EVENTS) {
    return { from: now, events: [], tooMany: true };
  }
  // The same payloads postMessage() and notify() publish: only ids
  const events: RealtimeEvent[] = [
    ...messages.map(({ id, conversationId }) => ({
      channel: DM_MESSAGE_CREATED_CHANNEL,
      payload: { conversationId, messageId: id.toString() },
    })),
    ...notifications.map(({ id }) => ({
      channel: "notification",
      payload: { notificationId: id.toString(), userId },
    })),
  ];
  return { from, events, tooMany: false };
}
