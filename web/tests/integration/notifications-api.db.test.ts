// @vitest-environment node
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/notifications/route";
import { POST } from "@/app/api/notifications/[id]/read/route";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";

// The real requireApiAuth needs NextAuth: fake it and say who is signed in.
// The users are real rows, because notifications point at them (foreign key).
vi.mock("@/lib/permissions/require-api-auth", () => ({
  requireApiAuth: vi.fn(),
}));

const EMAIL_PREFIX = "notifications-api-test-";

async function signIn(name: string) {
  const user = await prisma.user.create({ data: { email: `${EMAIL_PREFIX}${name}@example.com` } });
  vi.mocked(requireApiAuth).mockResolvedValue({
    id: user.id,
    email: user.email,
    nick: name,
    roleGlobal: "user",
  });
  return user;
}

function signOut() {
  vi.mocked(requireApiAuth).mockResolvedValue(
    Response.json({ error: "Unauthorized" }, { status: 401 }),
  );
}

function createNotification(userId: string) {
  return prisma.notification.create({
    data: { userId, type: "contact_request", payload: { contactId: "a0000000-0000-4000-8000-000000000501" } },
  });
}

// A DM has no user prefix: afterEach deletes these by id, and their messages go with them
const dmIds: string[] = [];

// A message of the author in a DM, already withdrawn (#105 sets deletedAt), and its notice
async function withdrawnDmNotice(authorId: string, contactId: string) {
  const message = await prisma.message.create({
    data: {
      body: "Texto retirado",
      createdAt: new Date("2026-12-03T17:30:00.000Z"),
      deletedAt: new Date("2026-12-04T09:00:00.000Z"),
      author: { connect: { id: authorId } },
      conversation: { create: { kind: "dm", participants: { create: [{ userId: authorId }, { userId: contactId }] } } },
    },
  });
  dmIds.push(message.conversationId);
  await prisma.notification.create({
    data: { userId: authorId, type: "message_withdrawn", payload: { messageId: message.id.toString() } },
  });
}

// Calls POST /api/notifications/<id>/read the way Next.js does
function markRead(id: string) {
  return POST(new Request(`http://localhost/api/notifications/${id}/read`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });
}

describe("Integration: notifications API", () => {
  afterEach(async () => {
    await prisma.conversation.deleteMany({ where: { id: { in: dmIds } } });
    dmIds.length = 0;
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("GET answers 401 without a session", async () => {
    signOut();

    const response = await GET();

    expect(response.status).toBe(401);
  });

  it("GET lists the user's notifications with string ids", async () => {
    const ana = await signIn("ana");
    const notification = await createNotification(ana.id);

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.notifications).toHaveLength(1);
    expect(body.notifications[0].id).toBe(notification.id.toString());
  });

  // The page needs the detail (#402); in JSON the date travels as ISO text
  it("GET sends the detail of a withdrawn message", async () => {
    const ana = await signIn("ana");
    const luis = await prisma.user.create({ data: { email: `${EMAIL_PREFIX}luis@example.com` } });
    await withdrawnDmNotice(ana.id, luis.id);

    const response = await GET();
    const body = await response.json();

    expect(body.notifications[0].detail).toEqual({ sentAt: "2026-12-03T17:30:00.000Z", chat: "dm", eventTitle: null });
  });

  // The list stops at 50, but the counter in the menu needs the real number
  it("GET counts every unread notification, also beyond the 50 it lists", async () => {
    const ana = await signIn("ana");
    const rows = Array.from({ length: 51 }, () => ({
      userId: ana.id,
      type: "contact_request",
      payload: { contactId: "a0000000-0000-4000-8000-000000000501" },
    }));
    await prisma.notification.createMany({ data: rows });

    const response = await GET();
    const body = await response.json();

    expect(body.notifications).toHaveLength(50);
    expect(body.unreadCount).toBe(51);
  });

  // Neither another user's notifications nor the ones already read go into the counter
  it("GET counts only the user's own unread notifications", async () => {
    const luis = await signIn("luis");
    await createNotification(luis.id);
    const ana = await signIn("ana");
    await createNotification(ana.id);
    const read = await createNotification(ana.id);
    await prisma.notification.update({ where: { id: read.id }, data: { readAt: new Date() } });

    const response = await GET();
    const body = await response.json();

    expect(body.unreadCount).toBe(1);
  });

  it("POST marks the user's own notification as read", async () => {
    const ana = await signIn("ana");
    const notification = await createNotification(ana.id);

    const response = await markRead(notification.id.toString());

    expect(response.status).toBe(204);
    const saved = await prisma.notification.findUnique({ where: { id: notification.id } });
    expect(saved?.readAt).not.toBe(null);
  });

  // A fixed past date, not two calls in a row: those can fall in the same
  // millisecond and hide an overwrite
  it("POST keeps the first readAt when the notification is already read", async () => {
    const ana = await signIn("ana");
    const notification = await createNotification(ana.id);
    const firstRead = new Date("2026-01-01T10:00:00Z");
    await prisma.notification.update({ where: { id: notification.id }, data: { readAt: firstRead } });

    const response = await markRead(notification.id.toString());

    expect(response.status).toBe(204);
    const saved = await prisma.notification.findUnique({ where: { id: notification.id } });
    expect(saved?.readAt).toEqual(firstRead);
  });

  it("POST answers 404 and changes nothing for another user's notification", async () => {
    const ana = await signIn("ana");
    const notification = await createNotification(ana.id);
    await signIn("luis");

    const response = await markRead(notification.id.toString());

    expect(response.status).toBe(404);
    const saved = await prisma.notification.findUnique({ where: { id: notification.id } });
    expect(saved?.readAt).toBe(null);
  });

  // A 19-digit id may not fit in Postgres bigint: it must be a 404, not a 500
  it.each(["hola", "-1", "4.5", "1234567890123456789"])("POST answers 404 for the id %s", async (id: string) => {
    await signIn("ana");

    const response = await markRead(id);

    expect(response.status).toBe(404);
  });
});
