// @vitest-environment node
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/orgs/[orgId]/resources/route";
import { CLUB_RESOURCE_CREATED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";

// The real requireApiOrgRole needs NextAuth and the memberships table: fake it.
// Who gets 404 and who 403 is tested with requireApiOrgRole itself.
vi.mock("@/lib/permissions/require-api-org-role", () => ({
  requireApiOrgRole: vi.fn(),
}));

// Who gets each notification is notifyClubMembers' job, tested through the Group repository
// against Postgres. Here, only what the route asks of it
vi.mock("@/lib/notifications/notify-club-members", () => ({
  notifyClubMembers: vi.fn(),
}));

// vi.mock runs before the rest of the file, so what its factories use must be
// created with vi.hoisted, which runs even earlier.
const fake = vi.hoisted(() => {
  const clubResourceCreate = vi.fn();
  // What $transaction hands its callback: the same create, so a test can tell it was passed on
  return { uploadsDir: "", clubResourceCreate, tx: { clubResource: { create: clubResourceCreate } } };
});

// A getter, so the route reads the temporary directory of the current test
vi.mock("@/lib/uploads/uploads-dir", () => ({
  get UPLOADS_DIR() {
    return fake.uploadsDir;
  },
}));

// No database here: $transaction runs its callback with the fake tx, whose create answers what
// Postgres would (with no rollback: that one is Postgres' own). No create outside it, so the
// row cannot be written outside the transaction
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: async (callback: (tx: typeof fake.tx) => Promise<unknown>) => callback(fake.tx),
  },
}));

const ORG_ID = "00000000-0000-0000-0000-00000000c001";
const RESOURCE_ID = "00000000-0000-0000-0000-00000000e001";
const CREATED_AT = new Date("2026-12-17T10:00:00.000Z");
// Written here, not imported, so changing the limit in the code breaks a test
const EIGHT_MB = 8 * 1024 * 1024;

const manager = {
  user: { id: "00000000-0000-0000-0000-000000000001", email: "coach@example.com", nick: "coach", roleGlobal: "user" as const },
  role: "manager" as const,
};

// "%PDF-1.7" and a few more bytes: checkPdf only looks at the first five
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%fake body\n");

// File only takes bytes backed by a plain ArrayBuffer, hence <ArrayBuffer>
function formWithFile(bytes: Uint8Array<ArrayBuffer>, name: string, type: string): FormData {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return form;
}

// Calls the route the way Next.js does
function post(form: FormData, contentLength: string | null = "1000"): Promise<Response> {
  const headers = new Headers();
  if (contentLength !== null) {
    headers.set("content-length", contentLength);
  }
  const request = new Request(`http://localhost/api/orgs/${ORG_ID}/resources`, { method: "POST", body: form, headers });
  return POST(request, { params: Promise.resolve({ orgId: ORG_ID }) });
}

// Every file under resources/, as paths relative to the uploads directory
async function savedFiles(): Promise<string[]> {
  try {
    return (await readdir(path.join(fake.uploadsDir, "resources"))).map((name) => path.join("resources", name));
  } catch {
    return [];
  }
}

beforeEach(async () => {
  vi.mocked(requireApiOrgRole).mockReset().mockResolvedValue(manager);
  fake.uploadsDir = await mkdtemp(path.join(tmpdir(), "club-resource-route-test-"));
  // Postgres gives back the row with its id and createdAt
  fake.clubResourceCreate.mockReset().mockImplementation(async ({ data }) => ({
    id: RESOURCE_ID,
    createdAt: CREATED_AT,
    ...data,
  }));
  vi.mocked(notifyClubMembers).mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  await rm(fake.uploadsDir, { recursive: true, force: true });
});

describe("POST /api/orgs/<orgId>/resources (#415)", () => {
  it("saves the PDF under resources/, records it for the club and answers it without its path", async () => {
    const response = await post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: RESOURCE_ID,
      name: "plan.pdf",
      sizeBytes: PDF_BYTES.length,
      createdAt: "2026-12-17T10:00:00.000Z",
    });
    const files = await savedFiles();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^resources\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/);
    expect(new Uint8Array(await readFile(path.join(fake.uploadsDir, files[0])))).toEqual(PDF_BYTES);
    expect(fake.clubResourceCreate).toHaveBeenCalledWith({
      data: { orgId: ORG_ID, name: "plan.pdf", sizeBytes: PDF_BYTES.length, path: files[0] },
    });
  });

  it("asks for clubResource.write and returns its answer as is, saving nothing", async () => {
    vi.mocked(requireApiOrgRole).mockResolvedValue(Response.json({ error: "Forbidden" }, { status: 403 }));

    const response = await post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"));

    expect(requireApiOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["clubResource.write"]);
    expect(response.status).toBe(403);
    expect(await savedFiles()).toEqual([]);
    expect(fake.clubResourceCreate).not.toHaveBeenCalled();
  });
});

describe("POST /api/orgs/<orgId>/resources: what it rejects (#415)", () => {
  // Nothing on disk and no row: checked after every rejection
  async function expectNothingSaved() {
    expect(await savedFiles()).toEqual([]);
    expect(fake.clubResourceCreate).not.toHaveBeenCalled();
  }

  it("rejects with 415 a text file named .pdf and sent as application/pdf", async () => {
    const text = new TextEncoder().encode("only text, whatever the name says");

    const response = await post(formWithFile(text, "plan.pdf", "application/pdf"));

    expect(response.status).toBe(415);
    await expectNothingSaved();
  });

  it("rejects with 413 a PDF one byte over 8 MB that fits in the declared size", async () => {
    const big = new Uint8Array(EIGHT_MB + 1);
    big.set(PDF_BYTES);

    const response = await post(formWithFile(big, "big.pdf", "application/pdf"), String(EIGHT_MB + 1024));

    expect(response.status).toBe(413);
    await expectNothingSaved();
  });

  it("rejects with 413 a request that declares 10 MiB, the Next.js proxy's cut, before reading it", async () => {
    const response = await post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"), String(10 * 1024 * 1024));

    expect(response.status).toBe(413);
    await expectNothingSaved();
  });

  it("rejects with 400 a file whose name is empty", async () => {
    // A browser always sends a name: only a hand-made request has filename=""
    const boundary = "test-boundary";
    const body =
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename=""\r\n` +
      `Content-Type: application/pdf\r\n\r\n%PDF-1.7\r\n--${boundary}--\r\n`;
    const request = new Request(`http://localhost/api/orgs/${ORG_ID}/resources`, {
      method: "POST",
      body,
      headers: { "content-length": String(body.length), "content-type": `multipart/form-data; boundary=${boundary}` },
    });

    const response = await POST(request, { params: Promise.resolve({ orgId: ORG_ID }) });

    expect(response.status).toBe(400);
    await expectNothingSaved();
  });

  it("rejects with 400 a name made only of spaces", async () => {
    const response = await post(formWithFile(PDF_BYTES, "   ", "application/pdf"));

    expect(response.status).toBe(400);
    await expectNothingSaved();
  });

  it("rejects with 400 a name of 201 characters", async () => {
    const response = await post(formWithFile(PDF_BYTES, `${"a".repeat(197)}.pdf`, "application/pdf"));

    expect(response.status).toBe(400);
    await expectNothingSaved();
  });

  it("keeps the spaces around a name that is not blank", async () => {
    const response = await post(formWithFile(PDF_BYTES, " plan de mayo.pdf ", "application/pdf"));

    expect(response.status).toBe(201);
    expect((await response.json()).name).toBe(" plan de mayo.pdf ");
  });

  it("accepts a name of exactly 200 characters", async () => {
    const name = `${"a".repeat(196)}.pdf`;

    const response = await post(formWithFile(PDF_BYTES, name, "application/pdf"));

    expect(response.status).toBe(201);
    expect((await response.json()).name).toBe(name);
  });
});

describe("POST /api/orgs/<orgId>/resources: disk and database (#415)", () => {
  it("never lets the file name choose where the file lands, and keeps it only to show", async () => {
    const response = await post(formWithFile(PDF_BYTES, "../../x.pdf", "application/pdf"));

    expect(response.status).toBe(201);
    const files = await savedFiles();
    expect(files).toHaveLength(1);
    expect(fake.clubResourceCreate).toHaveBeenCalledWith({
      data: { orgId: ORG_ID, name: "../../x.pdf", sizeBytes: PDF_BYTES.length, path: files[0] },
    });
    expect(files[0]).toMatch(/^resources\/[0-9a-f-]{36}\.pdf$/);
  });

  it("removes the saved file when the database write fails, and the error goes on", async () => {
    // Like a club purged in the same instant: the foreign key fails (P2003)
    fake.clubResourceCreate.mockRejectedValue(new Error("database write failed"));

    await expect(post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"))).rejects.toThrow(
      "database write failed",
    );
    expect(await savedFiles()).toEqual([]);
  });
});

describe("POST /api/orgs/<orgId>/resources: notifications (#443)", () => {
  it("notifies the club's Managers and Athletes except the author, with the tx that writes the row", async () => {
    const response = await post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"));

    expect(response.status).toBe(201);
    expect(notifyClubMembers).toHaveBeenCalledTimes(1);
    expect(notifyClubMembers).toHaveBeenCalledWith(fake.tx, notify, {
      orgId: ORG_ID,
      roles: ["manager", "athlete"],
      excludeUserId: manager.user.id,
      type: CLUB_RESOURCE_CREATED,
      payload: { orgId: ORG_ID, resourceId: RESOURCE_ID },
    });
  });

  // In Postgres the row goes back with the transaction; here, what the route does about the file
  it("removes the saved file when a notification fails, and the error goes on", async () => {
    vi.mocked(notifyClubMembers).mockRejectedValue(new Error("notify failed"));

    await expect(post(formWithFile(PDF_BYTES, "plan.pdf", "application/pdf"))).rejects.toThrow(
      "notify failed",
    );
    expect(await savedFiles()).toEqual([]);
  });
});
