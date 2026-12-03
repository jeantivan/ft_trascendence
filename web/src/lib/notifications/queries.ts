// Queries on the notifications table: each one only touches the given user's rows

import { prisma } from "@/lib/prisma";

// The latest 50, plus how many are unread in total: the menu counter needs the
// real number even when there are more than 50.
// Known limit (#238): two separate queries. A notify() that commits between them
// can leave the counter one off until the next refresh.
export async function listOwnNotifications(userId: string) {
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: userId },
      orderBy: { id: "desc" },
      take: 50,
      select: { id: true, type: true, payload: true, readAt: true, createdAt: true },
    }),
    prisma.notification.count({ where: { userId: userId, readAt: null } }),
  ]);
  return { notifications, unreadCount };
}

// Returns 1 if the notification is the user's (read now or before), 0 if not.
// Only writes readAt the first time: the GDPR export shows when it was first read.
export async function markNotificationRead(userId: string, notificationId: bigint) {
  const result = await prisma.notification.updateMany({
    where: { id: notificationId, userId: userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count === 1) {
    return 1;
  }
  // Nothing written: already read, or not this user's notification
  return prisma.notification.count({ where: { id: notificationId, userId: userId } });
}
