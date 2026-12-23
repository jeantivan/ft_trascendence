// @vitest-environment node
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET } from "@/app/api/orgs/[orgId]/resources/[id]/route";
import { CLUB_RESOURCE_DELETED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";

// Who gets 404 and who 403 is tested with requireApiOrgRole itself
vi.mock("@/lib/permissions/require-api-org-role", () => ({
  requireApiOrgRole: vi.fn(),
}));

// Who gets each notification is notifyClubMembers' job, tested through the Group repository
// against Postgres. Here, only what the route asks of it
vi.mock("@/lib/notifications/notify-club-members", () => ({
  notifyClubMembers: vi.fn(),
}));

// vi.mock runs before the rest of the file: what its factories use comes from vi.hoisted
const fake = vi.hoisted(() => {
  const clubResourceDelete = vi.fn();
  return {
    uploadsDir: "",
    clubResourceFindFirst: vi.fn(),
    clubResourceDelete,
    // What $transaction hands its callback: the same delete, so a test can tell it was passed on
    tx: { clubResource: { delete: clubResourceDelete } },
    // The fake database's one row was deleted
    rowDeleted: false,
  };
});

vi.mock("@/lib/uploads/uploads-dir", () => ({
  get UPLOADS_DIR() {
    return fake.uploadsDir;
  },
}));

// $transaction runs its callback with the fake tx (with no rollback: that one is Postgres' own).
// delete only inside it, so the row cannot be deleted outside the transaction
vi.mock("@/lib/prisma", () => ({
  prisma: {
    clubResource: { findFirst: fake.clubResourceFindFirst },
    $transaction: async (callback: (tx: typeof fake.tx) => Promise<unknown>) => callback(fake.tx),
  },
}));

const ORG_ID = "00000000-0000-0000-0000-00000000c001";
const RESOURCE_ID = "00000000-0000-0000-0000-00000000e001";
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%fake body\n");
// The one row in the fake database
const ROW = { id: RESOURCE_ID, orgId: ORG_ID, name: "plan.pdf", path: "resources/stored.pdf" };

const athlete = {
  user: { id: "00000000-0000-0000-0000-000000000002", email: "runner@example.com", nick: "runner", roleGlobal: "user" as const },
  role: "athlete" as const,
};

const manager = {
  user: { id: "00000000-0000-0000-0000-000000000001", email: "coach@example.com", nick: "coach", roleGlobal: "user" as const },
  role: "manager" as const,
};

// Call the route the way Next.js does
function getResource(ids = { orgId: ORG_ID, id: RESOURCE_ID }, query = ""): Promise<Response> {
  const request = new Request(`http://localhost/api/orgs/${ids.orgId}/resources/${ids.id}${query}`);
  return GET(request, { params: Promise.resolve(ids) });
}

function deleteResource(ids = { orgId: ORG_ID, id: RESOURCE_ID }): Promise<Response> {
  const request = new Request(`http://localhost/api/orgs/${ids.orgId}/resources/${ids.id}`, { method: "DELETE" });
  return DELETE(request, { params: Promise.resolve(ids) });
}

function storedFileExists(): boolean {
  return existsSync(path.join(fake.uploadsDir, ROW.path));
}

beforeEach(async () => {
  vi.mocked(requireApiOrgRole).mockReset().mockResolvedValue(athlete);
  // Like Prisma: a field left out of `where` does not filter, so a route that forgets
  // the club would find another club's row
  fake.clubResourceFindFirst.mockReset().mockImplementation(async ({ where }) => {
    const idMatches = where.id === undefined || where.id === ROW.id;
    const orgMatches = where.orgId === undefined || where.orgId === ROW.orgId;
    return idMatches && orgMatches ? { name: ROW.name, path: ROW.path } : null;
  });
  // Like Prisma: no row with that id in that club, or already deleted → P2025
  fake.rowDeleted = false;
  fake.clubResourceDelete.mockReset().mockImplementation(async ({ where }) => {
    const orgMatches = where.orgId === undefined || where.orgId === ROW.orgId;
    if (fake.rowDeleted || where.id !== ROW.id || !orgMatches) {
      throw Object.assign(new Error("No record was found for a delete."), { code: "P2025" });
    }
    fake.rowDeleted = true;
    return { path: ROW.path };
  });
  vi.mocked(notifyClubMembers).mockReset().mockResolvedValue(undefined);
  fake.uploadsDir = await mkdtemp(path.join(tmpdir(), "club-resource-file-test-"));
  await mkdir(path.join(fake.uploadsDir, "resources"));
  await writeFile(path.join(fake.uploadsDir, ROW.path), PDF_BYTES);
});

afterEach(async () => {
  await rm(fake.uploadsDir, { recursive: true, force: true });
});

describe("GET /api/orgs/<orgId>/resources/<id> (#415)", () => {
  it("serves the PDF inline to a member of the club, and no cache may keep it", async () => {
    const response = await getResource();

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF_BYTES);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe("inline; filename*=UTF-8''plan.pdf");
  });

  it("has the PDF opened isolated from the app", async () => {
    const response = await getResource();

    expect(response.headers.get("content-security-policy")).toBe("sandbox");
  });

  it("asks for clubResource.read and returns its answer as is", async () => {
    vi.mocked(requireApiOrgRole).mockResolvedValue(Response.json({ error: "Not Found" }, { status: 404 }));

    const response = await getResource();

    expect(requireApiOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["clubResource.read"]);
    expect(response.status).toBe(404);
    expect(fake.clubResourceFindFirst).not.toHaveBeenCalled();
  });
});

describe("GET /api/orgs/<orgId>/resources/<id>: 404 (#415)", () => {
  it("answers 404 to an id that is not a UUID, without asking the database", async () => {
    const response = await getResource({ orgId: ORG_ID, id: "not-a-uuid" });

    expect(response.status).toBe(404);
    expect(fake.clubResourceFindFirst).not.toHaveBeenCalled();
  });

  it("answers 404 to the id of a resource of another club", async () => {
    // A member of OTHER_CLUB asks for ROW, which belongs to ORG_ID
    const OTHER_CLUB = "00000000-0000-0000-0000-00000000c002";

    const response = await getResource({ orgId: OTHER_CLUB, id: RESOURCE_ID });

    expect(response.status).toBe(404);
  });

  it("answers 404 when the row is there but its file is not", async () => {
    await rm(path.join(fake.uploadsDir, ROW.path));

    const response = await getResource();

    expect(response.status).toBe(404);
  });
});

describe("GET /api/orgs/<orgId>/resources/<id>: Content-Disposition (#415)", () => {
  // The route takes the name from the row: here the row has this one
  function useRowName(name: string) {
    fake.clubResourceFindFirst.mockResolvedValue({ name, path: ROW.path });
  }

  it("asks the browser to save the file with ?download=1", async () => {
    const response = await getResource(undefined, "?download=1");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''plan.pdf");
  });

  it("percent-encodes the name: spaces, quotes, ' ( ) * and non-ASCII letters", async () => {
    // filename* (RFC 5987) allows letters, digits and a few signs: the rest goes as
    // %XX of its UTF-8 bytes (ñ is C3 B1)
    useRowName(`Plan "A" (v2) ñ*'s.pdf`);

    const response = await getResource();

    expect(response.headers.get("content-disposition")).toBe(
      "inline; filename*=UTF-8''Plan%20%22A%22%20%28v2%29%20%C3%B1%2A%27s.pdf",
    );
  });

  it("serves a name with a line break, encoded, instead of failing", async () => {
    // A raw line break is not allowed in a header value
    useRowName("plan\nB.pdf");

    const response = await getResource();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe("inline; filename*=UTF-8''plan%0AB.pdf");
  });
});

describe("DELETE /api/orgs/<orgId>/resources/<id> (#415)", () => {
  beforeEach(() => {
    vi.mocked(requireApiOrgRole).mockResolvedValue(manager);
  });

  it("lets a Manager delete a resource: the row and its file go", async () => {
    const response = await deleteResource();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(fake.rowDeleted).toBe(true);
    expect(storedFileExists()).toBe(false);
  });

  it("asks for clubResource.write and returns its answer as is, deleting nothing", async () => {
    vi.mocked(requireApiOrgRole).mockResolvedValue(Response.json({ error: "Forbidden" }, { status: 403 }));

    const response = await deleteResource();

    expect(requireApiOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["clubResource.write"]);
    expect(response.status).toBe(403);
    expect(fake.rowDeleted).toBe(false);
    expect(storedFileExists()).toBe(true);
  });

  it("answers 404 to an id that is not a UUID, without asking the database", async () => {
    const response = await deleteResource({ orgId: ORG_ID, id: "not-a-uuid" });

    expect(response.status).toBe(404);
    expect(fake.clubResourceDelete).not.toHaveBeenCalled();
  });

  it("answers 404 to the id of a resource of another club, deleting nothing", async () => {
    // A Manager of OTHER_CLUB tries to delete ROW, which belongs to ORG_ID
    const OTHER_CLUB = "00000000-0000-0000-0000-00000000c002";

    const response = await deleteResource({ orgId: OTHER_CLUB, id: RESOURCE_ID });

    expect(response.status).toBe(404);
    expect(fake.rowDeleted).toBe(false);
    expect(storedFileExists()).toBe(true);
  });

  it("answers 404 to a second delete of the same resource (a double click)", async () => {
    await deleteResource();

    const response = await deleteResource();

    expect(response.status).toBe(404);
  });

  it("still answers 200 when the file cannot be removed, and logs its id and path", async () => {
    // A folder where the file was: unlink fails (EISDIR)
    await rm(path.join(fake.uploadsDir, ROW.path));
    await mkdir(path.join(fake.uploadsDir, ROW.path));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await deleteResource();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(fake.rowDeleted).toBe(true);
    const logged = consoleError.mock.calls.flat();
    expect(logged).toContain(RESOURCE_ID);
    expect(logged).toContain(ROW.path);
    consoleError.mockRestore();
  });

  it("keeps the file when the row cannot be deleted, and the error goes on to a 500", async () => {
    fake.clubResourceDelete.mockRejectedValue(new Error("database delete failed"));

    await expect(deleteResource()).rejects.toThrow("database delete failed");
    expect(storedFileExists()).toBe(true);
  });
});

describe("DELETE /api/orgs/<orgId>/resources/<id>: notifications (#443)", () => {
  beforeEach(() => {
    vi.mocked(requireApiOrgRole).mockResolvedValue(manager);
  });

  it("notifies the club's Managers and Athletes except the author, with the tx that deletes the row", async () => {
    const response = await deleteResource();

    expect(response.status).toBe(200);
    expect(notifyClubMembers).toHaveBeenCalledTimes(1);
    expect(notifyClubMembers).toHaveBeenCalledWith(fake.tx, notify, {
      orgId: ORG_ID,
      roles: ["manager", "athlete"],
      excludeUserId: manager.user.id,
      type: CLUB_RESOURCE_DELETED,
      payload: { orgId: ORG_ID, resourceId: RESOURCE_ID },
    });
  });

  // In Postgres the row comes back with the transaction; here, what the route does about the file
  it("keeps the file when a notification fails, and the error goes on to a 500", async () => {
    vi.mocked(notifyClubMembers).mockRejectedValue(new Error("notify failed"));

    await expect(deleteResource()).rejects.toThrow("notify failed");
    expect(storedFileExists()).toBe(true);
  });

  it("answers 404 to a second delete of the same resource (a double click) and notifies only once", async () => {
    await deleteResource();

    const response = await deleteResource();

    expect(response.status).toBe(404);
    expect(notifyClubMembers).toHaveBeenCalledTimes(1);
  });
});
