// Demo notifications (#326), so /notifications and the menu count have something to show
// right after make dev. Written directly, without notify() or the SSE publish: nobody is
// connected while the seed runs.
import type { PrismaClient } from "../../src/generated/prisma/client";

export interface SeedNotification {
  id: bigint;
  userId: string;
  type: string;
  // Ids only (ADR 0001): never RPE, Feedback or a message
  payload: Record<string, string>;
  readAt: Date | null;
}

export async function ensureNotifications(db: PrismaClient, notifications: SeedNotification[]) {
  for (const notification of notifications) {
    // update: {} leaves an existing row as it is, so one read in the demo stays read
    await db.notification.upsert({
      where: { id: notification.id },
      create: notification,
      update: {},
    });
  }
  // An INSERT with its own id does not move the sequence: without this, notify() would
  // one day get 900001 and fail with P2002 (I10). GREATEST: it never goes backwards, as
  // the id is also the SSE Last-Event-ID
  await db.$executeRaw`SELECT setval('notifications_id_seq', GREATEST((SELECT MAX(id) FROM notifications), (SELECT last_value FROM notifications_id_seq)))`;
}
