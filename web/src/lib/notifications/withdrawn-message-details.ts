// The detail of a message_withdrawn notification (#402): when the message was sent and in
// which chat, never its body. Only this module turns payload.messageId into message data

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { MESSAGE_WITHDRAWN } from "./catalog";

export type WithdrawnMessageDetail = {
  sentAt: Date;
  chat: "dm" | "event";
  eventTitle: string | null;
};

// Not "Notification": that name is already the browser's (Web Notifications API)
type NotificationRow = { id: bigint; type: string; payload: Prisma.JsonValue };

// Largest bigint Postgres stores. Same rule as parseMessageId in lib/admin/message-reports.ts
const MAX_MESSAGE_ID = BigInt("9223372036854775807");

// null: another type of notification, or a payload without a valid id (I6: never a 500)
function withdrawnMessageId(notification: NotificationRow): bigint | null {
  if (notification.type !== MESSAGE_WITHDRAWN) return null;
  const payload = notification.payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const raw = payload.messageId;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const id = BigInt(raw);
  return id <= MAX_MESSAGE_ID ? id : null;
}

// One read for all the notifications, never one per notification. Key: the notification id.
// Only the user's own messages (I1): another one gives no detail
export async function readWithdrawnMessageDetails(
  userId: string,
  notifications: NotificationRow[],
): Promise<Map<bigint, WithdrawnMessageDetail>> {
  const messageIdOf = new Map<bigint, bigint>();
  for (const notification of notifications) {
    const messageId = withdrawnMessageId(notification);
    if (messageId !== null) messageIdOf.set(notification.id, messageId);
  }
  const details = new Map<bigint, WithdrawnMessageDetail>();
  if (messageIdOf.size === 0) return details;

  const messages = await prisma.message.findMany({
    where: { id: { in: [...messageIdOf.values()] }, authorId: userId },
    select: {
      id: true,
      createdAt: true,
      conversation: {
        select: {
          kind: true,
          // With the user's membership in the Event's club: empty if the user is not in it
          event: {
            select: {
              title: true,
              organization: { select: { memberships: { where: { userId: userId }, select: { userId: true } } } },
            },
          },
        },
      },
    },
  });
  for (const [notificationId, messageId] of messageIdOf) {
    const message = messages.find((candidate) => candidate.id === messageId);
    if (message === undefined) continue;
    // Outside the club the user does not see its Events (matrix #2), so no title (I4).
    // Known limit (#238): leaving the club right after this read still shows it once
    const event = message.conversation.event;
    let eventTitle: string | null = null;
    if (event !== null && event.organization.memberships.length > 0) {
      eventTitle = event.title;
    }
    details.set(notificationId, { sentAt: message.createdAt, chat: message.conversation.kind, eventTitle });
  }
  return details;
}
