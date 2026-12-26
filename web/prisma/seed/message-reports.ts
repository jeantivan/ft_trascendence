// Demo reports on messages (#156), so the Admin's panel (#105) has something to
// show right after make dev. Written directly, without the report action or notify():
// the Admin's notices of the pending ones go through ensureNotifications, as the
// action would leave them. The Event exists only to hold the chat: the Events part may reuse it.
// Messages are not health data; the counts line never shows their text.
import type { PrismaClient } from "../../src/generated/prisma/client";
import { MESSAGE_REPORT_CREATED } from "../../src/lib/notifications/catalog";
import {
  ADMIN_ID,
  ATHLETE_1_ID,
  ATHLETE_2_ID,
  CLUB_ID,
  MANAGER_ID,
  MESSAGE_1_ID,
  MESSAGE_2_ID,
  MESSAGE_3_ID,
  MESSAGE_4_ID,
  NOTIFICATION_4_ID,
  NOTIFICATION_5_ID,
  REPORT_1_ID,
  REPORT_2_ID,
  REPORT_3_ID,
  REPORTS_CHAT_ID,
  REPORTS_EVENT_ID,
} from "./ids";
import { ensureNotifications } from "./notifications";

const HOUR = 60 * 60 * 1000;

// Message 3 has two pending reports with different reasons; message 4 one
// report the Admin already dismissed. The Admin has an unread notice of each
// pending one. Returns how many reports and notices there are, for the seed's
// counts line. Dates are relative to now, but only the first run
// writes them: update: {} leaves existing rows as they are
export async function seedMessageReports(db: PrismaClient): Promise<{ reports: number; notifications: number }> {
  const now = Date.now();

  await db.event.upsert({
    where: { id: REPORTS_EVENT_ID },
    update: {},
    create: {
      id: REPORTS_EVENT_ID,
      orgId: CLUB_ID,
      createdBy: MANAGER_ID,
      title: "Rodaje del domingo",
      location: "Entrada del parque",
      startsAt: new Date(now + 7 * 24 * HOUR),
      conversation: { create: { id: REPORTS_CHAT_ID, kind: "event" } },
    },
  });

  // Both Athletes admitted: approved Spot Request and a row in the chat
  for (const userId of [ATHLETE_1_ID, ATHLETE_2_ID]) {
    await db.spotRequest.upsert({
      where: { eventId_userId: { eventId: REPORTS_EVENT_ID, userId } },
      update: {},
      create: { eventId: REPORTS_EVENT_ID, userId, status: "approved" },
    });
    await db.conversationParticipant.upsert({
      where: { conversationId_userId: { conversationId: REPORTS_CHAT_ID, userId } },
      update: {},
      create: { conversationId: REPORTS_CHAT_ID, userId },
    });
  }

  const messages = [
    { id: MESSAGE_1_ID, authorId: MANAGER_ID, body: "Quedamos a las 9 en la entrada del parque.", hoursAgo: 5 },
    { id: MESSAGE_2_ID, authorId: ATHLETE_1_ID, body: "¡Perfecto, allí estaré!", hoursAgo: 4 },
    { id: MESSAGE_3_ID, authorId: ATHLETE_2_ID, body: "Zapatillas a mitad de precio en ejemplo-tienda.test, ¡corred!", hoursAgo: 3 },
    { id: MESSAGE_4_ID, authorId: ATHLETE_1_ID, body: "Otra vez publicidad… qué pesado.", hoursAgo: 2 },
  ];
  for (const message of messages) {
    await db.message.upsert({
      where: { id: message.id },
      update: {},
      create: {
        id: message.id,
        conversationId: REPORTS_CHAT_ID,
        authorId: message.authorId,
        body: message.body,
        createdAt: new Date(now - message.hoursAgo * HOUR),
      },
    });
  }
  // An INSERT with its own id does not move the sequence: without this, the
  // first real message would one day get 910001 and fail with P2002 (like
  // notifications.ts). GREATEST: it never goes backwards
  await db.$executeRaw`SELECT setval('messages_id_seq', GREATEST((SELECT MAX(id) FROM messages), (SELECT last_value FROM messages_id_seq)))`;

  const reports = [
    { id: REPORT_1_ID, messageId: MESSAGE_3_ID, reporterId: ATHLETE_1_ID, reason: "spam", hoursAgo: 2.5 },
    { id: REPORT_2_ID, messageId: MESSAGE_3_ID, reporterId: MANAGER_ID, reason: "inappropriate", hoursAgo: 2 },
  ] as const;
  for (const report of reports) {
    await db.messageReport.upsert({
      where: { id: report.id },
      update: {},
      create: {
        id: report.id,
        messageId: report.messageId,
        reporterId: report.reporterId,
        reason: report.reason,
        createdAt: new Date(now - report.hoursAgo * HOUR),
      },
    });
  }
  // Already decided: dismissed by the Admin, so the panel is not only pending ones
  await db.messageReport.upsert({
    where: { id: REPORT_3_ID },
    update: {},
    create: {
      id: REPORT_3_ID,
      messageId: MESSAGE_4_ID,
      reporterId: ATHLETE_2_ID,
      reason: "harassment",
      status: "dismissed",
      createdAt: new Date(now - 1.5 * HOUR),
      resolvedAt: new Date(now - HOUR),
      resolvedById: ADMIN_ID,
    },
  });

  // Ids only (ADR 0001), as the action sends them: never the text of the message
  const notices = [
    { id: NOTIFICATION_4_ID, reportId: REPORT_1_ID },
    { id: NOTIFICATION_5_ID, reportId: REPORT_2_ID },
  ];
  await ensureNotifications(
    db,
    notices.map((notice) => ({
      id: notice.id,
      userId: ADMIN_ID,
      type: MESSAGE_REPORT_CREATED,
      payload: { reportId: notice.reportId, messageId: MESSAGE_3_ID.toString() },
      readAt: null,
    })),
  );

  return { reports: reports.length + 1, notifications: notices.length };
}
