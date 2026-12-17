// @vitest-environment node
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getFile } from "@/app/api/files/[id]/route";
import { GET as getEvents } from "@/app/api/events/route";
import { GET as getExportDownload } from "@/app/api/gdpr/export/[id]/download/route";
import { GET as getExportStatus } from "@/app/api/gdpr/export/[id]/route";
import { POST as postExport } from "@/app/api/gdpr/export/route";
import { POST as postExportCode } from "@/app/api/gdpr/export/otp/route";
import { GET as getNotifications } from "@/app/api/notifications/route";
import { POST as postNotificationRead } from "@/app/api/notifications/[id]/read/route";
import { DELETE as deleteResource, GET as getResource } from "@/app/api/orgs/[orgId]/resources/[id]/route";
import { POST as postResource } from "@/app/api/orgs/[orgId]/resources/route";
import { POST as postUpload } from "@/app/api/upload/route";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the API routes of Phase 2 (#367, matrix #2) and of the club
// resources (#415): the real guards and the real database, only the session is faked.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);

// The club resources write to disk: a temporary directory, never the uploads volume.
// A getter, so the routes read the directory of the current test
const uploads = vi.hoisted(() => ({ dir: "" }));
vi.mock("@/lib/uploads/uploads-dir", () => ({
  get UPLOADS_DIR() {
    return uploads.dir;
  },
}));

const PREFIX = "permissions-api-";
// A valid id that nothing in the test database has
const MISSING_ID = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";

let world: PermissionWorld;

beforeEach(async () => {
  uploads.dir = await mkdtemp(path.join(tmpdir(), PREFIX));
  world = await createWorld(PREFIX);
});
afterEach(async () => {
  await destroyWorld(PREFIX);
  await rm(uploads.dir, { recursive: true, force: true });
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
  [
    "POST /api/orgs/[orgId]/resources",
    () => postResource(request("POST", `/api/orgs/${MISSING_ID}/resources`), params({ orgId: MISSING_ID })),
  ],
  [
    "GET /api/orgs/[orgId]/resources/[id]",
    () =>
      getResource(
        request("GET", `/api/orgs/${MISSING_ID}/resources/${MISSING_ID}`),
        params({ orgId: MISSING_ID, id: MISSING_ID }),
      ),
  ],
  [
    "DELETE /api/orgs/[orgId]/resources/[id]",
    () =>
      deleteResource(
        request("DELETE", `/api/orgs/${MISSING_ID}/resources/${MISSING_ID}`),
        params({ orgId: MISSING_ID, id: MISSING_ID }),
      ),
  ],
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

describe("Permissions: the resources of a club are for its members (#415)", () => {
  const PDF = "%PDF-1.7\n%fake body\n";

  // A resource of club A, with its file: without it GET answers 404 to everyone
  async function resourceOfClubA() {
    const resource = await prisma.clubResource.create({
      data: { orgId: world.clubA.id, name: "plan.pdf", sizeBytes: PDF.length, path: `resources/${PREFIX}plan.pdf` },
    });
    await mkdir(path.join(uploads.dir, "resources"), { recursive: true });
    await writeFile(path.join(uploads.dir, resource.path), PDF);
    return resource;
  }

  // A correct upload: only the permission can refuse it
  function upload(): Promise<Response> {
    const form = new FormData();
    form.append("file", new File([PDF], "nuevo.pdf", { type: "application/pdf" }));
    return postResource(
      request("POST", `/api/orgs/${world.clubA.id}/resources`, { body: form, headers: { "Content-Length": "1000" } }),
      params({ orgId: world.clubA.id }),
    );
  }

  function open(id: string): Promise<Response> {
    return getResource(
      request("GET", `/api/orgs/${world.clubA.id}/resources/${id}`),
      params({ orgId: world.clubA.id, id }),
    );
  }

  function remove(id: string): Promise<Response> {
    return deleteResource(
      request("DELETE", `/api/orgs/${world.clubA.id}/resources/${id}`),
      params({ orgId: world.clubA.id, id }),
    );
  }

  const namesOfClubA = async () =>
    (await prisma.clubResource.findMany({ where: { orgId: world.clubA.id } })).map((resource) => resource.name);

  it.each([
    ["the Manager of another club", () => world.managerB],
    ["an Athlete of another club", () => world.athleteB],
    ["a user with no club", () => world.loner],
    ["an Admin", () => world.admin],
  ])("answers 404 to %s who uploads, opens or deletes, and changes nothing", async (_who, who) => {
    const resource = await resourceOfClubA();
    signInAs(who());

    expect((await upload()).status).toBe(404);
    expect((await open(resource.id)).status).toBe(404);
    expect((await remove(resource.id)).status).toBe(404);

    expect(await namesOfClubA()).toEqual(["plan.pdf"]);
    await access(path.join(uploads.dir, resource.path));
  });

  it("lets an Athlete of the club open it, and answers 403 to their upload and delete", async () => {
    const resource = await resourceOfClubA();
    signInAs(world.athleteA);

    const opened = await open(resource.id);
    expect(opened.status).toBe(200);
    expect(await opened.text()).toBe(PDF);
    expect((await upload()).status).toBe(403);
    expect((await remove(resource.id)).status).toBe(403);

    expect(await namesOfClubA()).toEqual(["plan.pdf"]);
    await access(path.join(uploads.dir, resource.path));
  });

  it("lets the Manager of the club upload, open and delete", async () => {
    const resource = await resourceOfClubA();
    signInAs(world.managerA);

    expect((await upload()).status).toBe(201);
    expect((await open(resource.id)).status).toBe(200);
    expect((await remove(resource.id)).status).toBe(200);

    expect(await namesOfClubA()).toEqual(["nuevo.pdf"]);
  });
});
