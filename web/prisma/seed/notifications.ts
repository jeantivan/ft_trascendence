// Demo notifications (#326), so /notifications and the menu count have something to show
// right after make dev. Written directly, without notify() or the SSE publish: nobody is
// connected while the seed runs.
import type { PrismaClient } from "../../src/generated/prisma/client";
import { TRAINING_SESSION_UPDATED } from "../../src/lib/notifications/catalog";
import {
  ATHLETE_1_ID,
  ATHLETE_2_ID,
  CLUB_ID,
  GROUP_ADVANCED_ID,
  GROUP_BEGINNERS_ID,
  NOTIFICATION_1_ID,
  NOTIFICATION_2_ID,
  NOTIFICATION_3_ID,
} from "./ids";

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

// Athlete 1: one unread and one read, so the page shows both looks. Athlete 2: one of
// their own group. Returns how many there are, for the seed's counts line
export async function seedNotifications(db: PrismaClient): Promise<number> {
  const beginnersPayload = { orgId: CLUB_ID, sessionId: await firstGroupSessionId(db, GROUP_BEGINNERS_ID), groupId: GROUP_BEGINNERS_ID };
  const advancedPayload = { orgId: CLUB_ID, sessionId: await firstGroupSessionId(db, GROUP_ADVANCED_ID), groupId: GROUP_ADVANCED_ID };
  const notifications: SeedNotification[] = [
    { id: NOTIFICATION_1_ID, userId: ATHLETE_1_ID, type: TRAINING_SESSION_UPDATED, payload: beginnersPayload, readAt: null },
    { id: NOTIFICATION_2_ID, userId: ATHLETE_1_ID, type: TRAINING_SESSION_UPDATED, payload: beginnersPayload, readAt: new Date() },
    { id: NOTIFICATION_3_ID, userId: ATHLETE_2_ID, type: TRAINING_SESSION_UPDATED, payload: advancedPayload, readAt: null },
  ];
  await ensureNotifications(db, notifications);
  return notifications.length;
}

// Each notification points to the first session of its group, read from the database:
// the history is created only once (#226), so this run's generated ids might not exist
async function firstGroupSessionId(db: PrismaClient, groupId: string): Promise<string> {
  const session = await db.trainingSession.findFirst({
    where: { groupId },
    orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (session === null) {
    throw new Error(`Group ${groupId} has no session for its demo notification`);
  }
  return session.id;
}
