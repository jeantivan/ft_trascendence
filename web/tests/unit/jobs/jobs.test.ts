// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { sweepOrphanClubResources as SweepOrphanClubResources } from "@/lib/club-resources/sweep-orphan-club-resources";
import type { purgeOldAuditRows as PurgeOldAuditRows } from "@/lib/gdpr/audit";
import type { purgeExpiredExports as PurgeExpiredExports } from "@/lib/gdpr/export/purge-expired-exports";
import type { purgeExpiredOrganizations as PurgeExpiredOrganizations } from "@/lib/org/purge-expired-organizations";
import type { sweepOrphanAvatars as SweepOrphanAvatars } from "@/lib/uploads/sweep-orphan-avatars";

// vi.mock runs before the rest of the file, so its values are created with vi.hoisted.
// Each mock has the type of the function it replaces, so its calls are typed too
const {
  prisma,
  purgeOldAuditRows,
  sweepOrphanAvatars,
  purgeExpiredOrganizations,
  sweepOrphanClubResources,
  purgeExpiredExports,
} = vi.hoisted(() => ({
  prisma: { fake: "prisma client" },
  purgeOldAuditRows: vi.fn<typeof PurgeOldAuditRows>(async () => 4),
  sweepOrphanAvatars: vi.fn<typeof SweepOrphanAvatars>(async () => 3),
  purgeExpiredOrganizations: vi.fn<typeof PurgeExpiredOrganizations>(async () => 1),
  sweepOrphanClubResources: vi.fn<typeof SweepOrphanClubResources>(async () => 5),
  purgeExpiredExports: vi.fn<typeof PurgeExpiredExports>(async () => 2),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/gdpr/audit", () => ({ purgeOldAuditRows }));
vi.mock("@/lib/uploads/sweep-orphan-avatars", () => ({ sweepOrphanAvatars }));
vi.mock("@/lib/org/purge-expired-organizations", () => ({ purgeExpiredOrganizations }));
vi.mock("@/lib/club-resources/sweep-orphan-club-resources", () => ({ sweepOrphanClubResources }));
vi.mock("@/lib/gdpr/export/purge-expired-exports", () => ({ purgeExpiredExports }));

import { JOBS } from "@/lib/jobs/jobs";

// The clock is fixed, so each job must pass exactly this date: a date in the future
// (or any other) fails, not only one in the past
const NOW = new Date("2026-12-01T03:00:00.000Z");

// The uploads volume as docker-compose.yml mounts it in the app container. Written here on
// purpose instead of importing lib/uploads/uploads-dir.ts: if that path changes, this test fails
const UPLOADS_DIR = "/data/uploads";

function job(name: string) {
  const found = JOBS.find((j) => j.name === name);
  expect(found, `job "${name}"`).toBeDefined();
  return found!;
}

describe("JOBS", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("purges the audit_log rows older than 12 months with the app's database and today's date", async () => {
    expect(await job("audit_log purge").run()).toBe(4);
    expect(purgeOldAuditRows).toHaveBeenCalledExactlyOnceWith(prisma, NOW);
  });

  it("sweeps the orphan avatar files with the app's database, the uploads volume and today's date", async () => {
    expect(await job("orphan avatar sweep").run()).toBe(3);
    expect(sweepOrphanAvatars).toHaveBeenCalledExactlyOnceWith(prisma, UPLOADS_DIR, NOW);
  });

  it("purges the clubs whose scheduled deletion has come with the app's database and today's date", async () => {
    expect(await job("organization purge").run()).toBe(1);
    expect(purgeExpiredOrganizations).toHaveBeenCalledExactlyOnceWith(prisma, NOW);
  });

  it("sweeps the orphan club resource files with the app's database, the uploads volume and today's date", async () => {
    expect(await job("orphan club resource sweep").run()).toBe(5);
    expect(sweepOrphanClubResources).toHaveBeenCalledExactlyOnceWith(prisma, UPLOADS_DIR, NOW);
  });

  // The purge deletes the rows and leaves the files: the sweep after it removes them in
  // the same run, not 24 hours later (#415)
  it("sweeps the club resources after purging the clubs", () => {
    const names = JOBS.map((j) => j.name);

    expect(names).toContain("orphan club resource sweep");
    expect(names.indexOf("orphan club resource sweep")).toBeGreaterThan(names.indexOf("organization purge"));
  });

  it("purges the expired exports with the app's database, the uploads volume and today's date", async () => {
    expect(await job("export purge").run()).toBe(2);
    expect(purgeExpiredExports).toHaveBeenCalledExactlyOnceWith(prisma, UPLOADS_DIR, NOW);
  });
});
