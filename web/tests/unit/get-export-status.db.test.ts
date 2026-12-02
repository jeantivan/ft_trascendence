// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { getActiveExport, getExportStatus } from "@/lib/gdpr/export/get-export-status";
import { STUCK_PENDING_MS } from "@/lib/gdpr/export/request-export";

// These tests delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const USER_ID = "99999999-9999-4999-8999-999999999999";
const OTHER_USER_ID = "99999999-9999-4999-8999-999999999998";

describe("getExportStatus", () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  beforeEach(async () => {
    await db.user.create({ data: { id: USER_ID, email: "export-status@example.test" } });
  });

  afterEach(async () => {
    await db.user.deleteMany({ where: { id: USER_ID } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("returns the status and expiry of the user's own export", async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const row = await db.dataExport.create({
      data: { userId: USER_ID, status: "ready", tokenHash: "h", path: "exports/x.zip", expiresAt },
    });

    expect(await getExportStatus(USER_ID, row.id, db)).toEqual({ status: "ready", expiresAt });
  });

  it("returns null for another user's export, the same as for an unknown id", async () => {
    const row = await db.dataExport.create({ data: { userId: USER_ID } });

    expect(await getExportStatus(OTHER_USER_ID, row.id, db)).toBeNull();
    expect(await getExportStatus(USER_ID, "00000000-0000-4000-8000-000000000000", db)).toBeNull();
  });
});

describe("getActiveExport", () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  beforeEach(async () => {
    await db.user.create({ data: { id: USER_ID, email: "active-export@example.test" } });
  });

  afterEach(async () => {
    await db.user.deleteMany({ where: { id: USER_ID } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("returns pending or unexpired ready export for the user", async () => {
    const now = new Date();
    const pending = await db.dataExport.create({
      data: { userId: USER_ID, status: "pending", createdAt: now },
    });
    expect(await getActiveExport(USER_ID, db, now)).toEqual({
      id: pending.id,
      status: "pending",
      expiresAt: null,
    });

    await db.dataExport.deleteMany({ where: { userId: USER_ID } });
    const expiresAt = new Date(now.getTime() + 60_000);
    const ready = await db.dataExport.create({
      data: { userId: USER_ID, status: "ready", tokenHash: "h", path: "exports/x.zip", expiresAt },
    });
    expect(await getActiveExport(USER_ID, db, now)).toEqual({
      id: ready.id,
      status: "ready",
      expiresAt,
    });
  });

  it("ignores failed, expired ready, stuck pending, and another user's exports", async () => {
    const now = new Date();
    await db.dataExport.create({ data: { userId: USER_ID, status: "failed" } });
    await db.dataExport.create({
      data: {
        userId: USER_ID,
        status: "ready",
        tokenHash: "h",
        path: "exports/old.zip",
        expiresAt: new Date(now.getTime() - 1000),
      },
    });
    await db.dataExport.create({
      data: {
        userId: USER_ID,
        status: "pending",
        createdAt: new Date(now.getTime() - STUCK_PENDING_MS - 1000),
      },
    });

    expect(await getActiveExport(USER_ID, db, now)).toBeNull();
    expect(await getActiveExport(OTHER_USER_ID, db, now)).toBeNull();
  });
});
