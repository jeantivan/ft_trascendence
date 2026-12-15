// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { listOwnNotifications, markNotificationRead } from "@/lib/notifications/queries";

// Users created here share this prefix, so afterEach deletes only them
// (their notifications go too: onDelete Cascade)
const EMAIL_PREFIX = "notification-queries-test-";

function createUser(name: string) {
  return prisma.user.create({ data: { email: `${EMAIL_PREFIX}${name}@example.com` } });
}

function createNotification(userId: string) {
  return prisma.notification.create({
    data: { userId, type: "contact_request", payload: { contactId: "a0000000-0000-4000-8000-000000000401" } },
  });
}

// Clubs created here share this prefix: deleting them takes their Events, chats and messages
const CLUB_PREFIX = "notification-queries-test-club-";
const SENT_AT = new Date("2026-12-03T17:30:00.000Z");
const WITHDRAWN_AT = new Date("2026-12-04T09:00:00.000Z");

// A message of the author in the chat of an Event of the club, already withdrawn:
// withdrawing only sets deletedAt (#105), so a real one always has it
async function withdrawnEventMessage(authorId: string, orgId: string, title: string) {
  return prisma.message.create({
    data: {
      body: "Texto retirado",
      createdAt: SENT_AT,
      deletedAt: WITHDRAWN_AT,
      author: { connect: { id: authorId } },
      conversation: {
        create: {
          kind: "event",
          event: { create: { title, location: "Parque", startsAt: SENT_AT, organization: { connect: { id: orgId } } } },
        },
      },
    },
  });
}

// A DM has no club: afterEach deletes these by id, and their messages go with them
const dmIds: string[] = [];

async function withdrawnDmMessage(authorId: string, contactId: string) {
  const message = await prisma.message.create({
    data: {
      body: "Texto retirado",
      createdAt: SENT_AT,
      deletedAt: WITHDRAWN_AT,
      author: { connect: { id: authorId } },
      conversation: { create: { kind: "dm", participants: { create: [{ userId: authorId }, { userId: contactId }] } } },
    },
  });
  dmIds.push(message.conversationId);
  return message;
}

async function createClubMember(userId: string, name: string) {
  const club = await prisma.organization.create({ data: { name: `${CLUB_PREFIX}${name}`, timezone: "Europe/Madrid" } });
  await prisma.membership.create({ data: { userId, orgId: club.id, role: "athlete" } });
  return club.id;
}

function createWithdrawnNotice(userId: string, messageId: bigint) {
  return prisma.notification.create({
    data: { userId, type: "message_withdrawn", payload: { messageId: messageId.toString() } },
  });
}

describe("Integration: notification queries", () => {
  afterEach(async () => {
    await prisma.conversation.deleteMany({ where: { id: { in: dmIds } } });
    dmIds.length = 0;
    await prisma.organization.deleteMany({ where: { name: { startsWith: CLUB_PREFIX } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("lists only the user's own notifications, newest first", async () => {
    const ana = await createUser("ana");
    const luis = await createUser("luis");
    const older = await createNotification(ana.id);
    const newer = await createNotification(ana.id);
    await createNotification(luis.id);

    const { notifications } = await listOwnNotifications(ana.id);

    expect(notifications.map((notification) => notification.id)).toEqual([newer.id, older.id]);
  });

  it("marks the user's own notification as read", async () => {
    const ana = await createUser("ana");
    const notification = await createNotification(ana.id);

    const count = await markNotificationRead(ana.id, notification.id);

    expect(count).toBe(1);
  });

  it("does not mark another user's notification", async () => {
    const ana = await createUser("ana");
    const luis = await createUser("luis");
    const notification = await createNotification(ana.id);

    const count = await markNotificationRead(luis.id, notification.id);

    expect(count).toBe(0);
  });

  it("still counts the notification when it is already read", async () => {
    const ana = await createUser("ana");
    const notification = await createNotification(ana.id);

    await markNotificationRead(ana.id, notification.id);
    const count = await markNotificationRead(ana.id, notification.id);

    expect(count).toBe(1);
  });

  it("gives the date and Event title of the user's own withdrawn message", async () => {
    const ana = await createUser("ana");
    const clubId = await createClubMember(ana.id, "ana");
    const message = await withdrawnEventMessage(ana.id, clubId, "Rodaje largo");
    await createWithdrawnNotice(ana.id, message.id);

    const { notifications } = await listOwnNotifications(ana.id);

    // toEqual fails on any extra field: the body never leaves the database (I2)
    expect(notifications[0].detail).toEqual({ sentAt: SENT_AT, chat: "event", eventTitle: "Rodaje largo" });
  });

  it("gives no detail for a withdrawn message the user did not write", async () => {
    const ana = await createUser("ana");
    const luis = await createUser("luis");
    const clubId = await createClubMember(luis.id, "luis");
    // Ana is in the club too: only the author check can hide the detail
    await prisma.membership.create({ data: { userId: ana.id, orgId: clubId, role: "athlete" } });
    const message = await withdrawnEventMessage(luis.id, clubId, "Rodaje largo");
    await createWithdrawnNotice(ana.id, message.id);

    const { notifications } = await listOwnNotifications(ana.id);

    expect(notifications[0].detail).toBeNull();
  });

  it("gives no detail when the withdrawn message no longer exists", async () => {
    const ana = await createUser("ana");
    const clubId = await createClubMember(ana.id, "ana");
    const message = await withdrawnEventMessage(ana.id, clubId, "Rodaje largo");
    await createWithdrawnNotice(ana.id, message.id);
    // Deleting the Event takes its chat and the message (onDelete Cascade)
    await prisma.event.deleteMany({ where: { conversation: { id: message.conversationId } } });

    const { notifications } = await listOwnNotifications(ana.id);

    expect(notifications[0].detail).toBeNull();
  });

  it("hides the Event title once the user has left the club", async () => {
    const ana = await createUser("ana");
    const luis = await createUser("luis");
    const clubId = await createClubMember(ana.id, "ana");
    // Luis stays: the check is Ana's membership, not whether the club has members
    await prisma.membership.create({ data: { userId: luis.id, orgId: clubId, role: "athlete" } });
    const message = await withdrawnEventMessage(ana.id, clubId, "Rodaje largo");
    await createWithdrawnNotice(ana.id, message.id);
    // Leaving the club deletes the membership row
    await prisma.membership.delete({ where: { userId_orgId: { userId: ana.id, orgId: clubId } } });

    const { notifications } = await listOwnNotifications(ana.id);

    expect(notifications[0].detail).toEqual({ sentAt: SENT_AT, chat: "event", eventTitle: null });
  });

  it("says it was a private message for a DM", async () => {
    const ana = await createUser("ana");
    const luis = await createUser("luis");
    const message = await withdrawnDmMessage(ana.id, luis.id);
    await createWithdrawnNotice(ana.id, message.id);

    const { notifications } = await listOwnNotifications(ana.id);

    expect(notifications[0].detail).toEqual({ sentAt: SENT_AT, chat: "dm", eventTitle: null });
  });
});
