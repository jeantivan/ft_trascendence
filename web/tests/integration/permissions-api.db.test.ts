// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getFile } from "@/app/api/files/[id]/route";
import { GET as getEvents } from "@/app/api/events/route";
import { GET as getExportDownload } from "@/app/api/gdpr/export/[id]/download/route";
import { GET as getExportStatus } from "@/app/api/gdpr/export/[id]/route";
import { POST as postExport } from "@/app/api/gdpr/export/route";
import { POST as postExportCode } from "@/app/api/gdpr/export/otp/route";
import { GET as getNotifications } from "@/app/api/notifications/route";
import { POST as postNotificationRead } from "@/app/api/notifications/[id]/read/route";
import { POST as postUpload } from "@/app/api/upload/route";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the Phase 2 API routes (#367, matrix #2): the real guards
// and the real database, only the session is faked.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);

const PREFIX = "permissions-api-";
// A valid id that nothing in the test database has
const MISSING_ID = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";

let world: PermissionWorld;

beforeEach(async () => {
  world = await createWorld(PREFIX);
});
afterEach(async () => {
  await destroyWorld(PREFIX);
});
afterAll(async () => {
  await prisma.$disconnect();
});

const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const request = (method: string, path: string, init: RequestInit = {}) =>
  new Request(`http://localhost${path}`, { method, ...init });

// Every route that needs a session, called the way Next.js does
const SIGNED_IN_ROUTES: Array<[string, () => Promise<Response>]> = [
  ["GET /api/notifications", () => getNotifications()],
  [
    "POST /api/notifications/[id]/read",
    () => postNotificationRead(request("POST", "/api/notifications/1/read"), params({ id: "1" })),
  ],
  ["GET /api/files/[id]", () => getFile(request("GET", `/api/files/${MISSING_ID}`), params({ id: MISSING_ID }))],
  ["POST /api/upload", () => postUpload(request("POST", "/api/upload"))],
  ["POST /api/gdpr/export/otp", () => postExportCode()],
  ["POST /api/gdpr/export", () => postExport(request("POST", "/api/gdpr/export"))],
  [
    "GET /api/gdpr/export/[id]",
    () => getExportStatus(request("GET", `/api/gdpr/export/${MISSING_ID}`), params({ id: MISSING_ID })),
  ],
  [
    "GET /api/gdpr/export/[id]/download",
    () =>
      getExportDownload(
        request("GET", `/api/gdpr/export/${MISSING_ID}/download?token=x`),
        params({ id: MISSING_ID }),
      ),
  ],
  ["GET /api/events", () => getEvents(request("GET", "/api/events"))],
];

describe("Permissions: API routes need a live account", () => {
  it.each(SIGNED_IN_ROUTES)("%s answers 401 without a session", async (_name, call) => {
    signInAs(null);

    expect((await call()).status).toBe(401);
  });

  it.each(SIGNED_IN_ROUTES)("%s answers 401 to a blocked account", async (_name, call) => {
    signInAs(world.blockedAthleteA);

    expect((await call()).status).toBe(401);
  });

  it.each(SIGNED_IN_ROUTES)("%s answers 401 once the account is deleted", async (_name, call) => {
    const ghost = await prisma.user.create({ data: { email: `${PREFIX}ghost@example.com` } });
    signInAs(ghost);
    await prisma.user.delete({ where: { id: ghost.id } });

    expect((await call()).status).toBe(401);
  });

  // The block must show on the next request, with the same session cookie
  it("an account blocked in the middle of a session is refused on the next request", async () => {
    signInAs(world.athleteA);
    expect((await getNotifications()).status).toBe(200);

    await prisma.user.update({ where: { id: world.athleteA.id }, data: { blockedAt: new Date() } });

    expect((await getNotifications()).status).toBe(401);
  });
});

describe("Permissions: notifications are only the user's own", () => {
  it("does not list another user's notifications, even in the same club", async () => {
    await prisma.notification.create({
      data: { userId: world.athleteA.id, type: "contact_request", payload: { contactId: MISSING_ID } },
    });
    signInAs(world.otherAthleteA);

    const body = await (await getNotifications()).json();

    expect(body.notifications).toEqual([]);
    expect(body.unreadCount).toBe(0);
  });

  it.each([
    ["a club-mate", () => world.otherAthleteA],
    ["their Manager", () => world.managerA],
    ["an Admin", () => world.admin],
  ])("answers 404 to %s who marks it as read, and leaves it unread", async (_who, who) => {
    const notification = await prisma.notification.create({
      data: { userId: world.athleteA.id, type: "contact_request", payload: { contactId: MISSING_ID } },
    });
    signInAs(who());
    const id = notification.id.toString();

    const response = await postNotificationRead(
      request("POST", `/api/notifications/${id}/read`),
      params({ id }),
    );

    expect(response.status).toBe(404);
    const after = await prisma.notification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(after.readAt).toBeNull();
  });

  it("lets the owner mark it as read", async () => {
    const notification = await prisma.notification.create({
      data: { userId: world.athleteA.id, type: "contact_request", payload: { contactId: MISSING_ID } },
    });
    signInAs(world.athleteA);
    const id = notification.id.toString();

    const response = await postNotificationRead(
      request("POST", `/api/notifications/${id}/read`),
      params({ id }),
    );

    expect(response.status).toBe(204);
  });
});

// GET /api/files/[id] answers the silhouette (200) whenever the viewer may not see
// the photo, so nobody learns whether it exists (#23). A request that already has
// the photo (If-None-Match) only gets 304 after the permission check: that tells
// "allowed" from "silhouette" without needing the file on disk.
describe("Permissions: who can see whose avatar (#23)", () => {
  async function avatarOf(owner: { id: string }) {
    return prisma.avatar.create({
      data: { ownerId: owner.id, mimeType: "image/webp", sizeBytes: 1, path: `avatars/${PREFIX}${owner.id}.webp` },
    });
  }

  async function status(viewer: { id: string }, avatarId: string): Promise<{ code: number; type: string | null }> {
    signInAs(viewer);
    const response = await getFile(
      request("GET", `/api/files/${avatarId}`, { headers: { "If-None-Match": `"${avatarId}"` } }),
      params({ id: avatarId }),
    );
    return { code: response.status, type: response.headers.get("Content-Type") };
  }

  it.each([
    ["the owner", () => world.athleteA],
    ["a club-mate", () => world.otherAthleteA],
    ["the Manager of the club", () => world.managerA],
    ["an Admin", () => world.admin],
  ])("lets %s see it", async (_who, who) => {
    const avatar = await avatarOf(world.athleteA);

    expect((await status(who(), avatar.id)).code).toBe(304);
  });

  it.each([
    ["an Athlete of another club", () => world.athleteB],
    ["the Manager of another club", () => world.managerB],
    ["a user with no club", () => world.loner],
  ])("shows %s the silhouette", async (_who, who) => {
    const avatar = await avatarOf(world.athleteA);

    expect(await status(who(), avatar.id)).toEqual({ code: 200, type: "image/svg+xml" });
  });

  it("lets an accepted Contact from another club see it, and not a pending one", async () => {
    const avatar = await avatarOf(world.athleteA);
    const [userA, userB] = [world.athleteA.id, world.athleteB.id].sort();
    await prisma.contact.create({
      data: { userA, userB, requestedBy: world.athleteB.id, status: "pending" },
    });
    expect(await status(world.athleteB, avatar.id)).toEqual({ code: 200, type: "image/svg+xml" });

    await prisma.contact.update({
      where: { userA_userB: { userA, userB } },
      data: { status: "accepted" },
    });

    expect((await status(world.athleteB, avatar.id)).code).toBe(304);
  });

  it("stops showing it to someone who leaves the club", async () => {
    const avatar = await avatarOf(world.athleteA);
    expect((await status(world.otherAthleteA, avatar.id)).code).toBe(304);

    await prisma.membership.delete({
      where: { userId_orgId: { userId: world.otherAthleteA.id, orgId: world.clubA.id } },
    });

    expect(await status(world.otherAthleteA, avatar.id)).toEqual({ code: 200, type: "image/svg+xml" });
  });
});

describe("Permissions: a data export belongs to its owner", () => {
  it("shows the status to the owner and answers 404 to everyone else, Admin included", async () => {
    const dataExport = await prisma.dataExport.create({ data: { userId: world.athleteA.id } });
    const status = async (viewer: { id: string }) => {
      signInAs(viewer);
      return (
        await getExportStatus(request("GET", `/api/gdpr/export/${dataExport.id}`), params({ id: dataExport.id }))
      ).status;
    };

    expect(await status(world.athleteA)).toBe(200);
    expect(await status(world.otherAthleteA)).toBe(404);
    expect(await status(world.managerA)).toBe(404);
    expect(await status(world.admin)).toBe(404);
  });

  it("answers 404 to the download of someone else's export, even with the right token", async () => {
    const token = "a-token-the-owner-got-by-email";
    const { createHash } = await import("node:crypto");
    const dataExport = await prisma.dataExport.create({
      data: {
        userId: world.athleteA.id,
        status: "ready",
        tokenHash: createHash("sha256").update(token).digest("hex"),
        path: `exports/${PREFIX}x.zip`,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    signInAs(world.admin);

    const response = await getExportDownload(
      request("GET", `/api/gdpr/export/${dataExport.id}/download?token=${token}`),
      params({ id: dataExport.id }),
    );

    expect(response.status).toBe(404);
  });
});
