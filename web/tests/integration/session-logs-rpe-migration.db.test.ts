// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

// These tests create and delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

// db-test always starts empty, so prisma migrate deploy runs this migration on
// no rows. Here it runs again by hand, on rows like those of the old demo seed.
const MIGRATION_PATH = "prisma/migrations/20261210203242_session_logs_rpe_only_completed/migration.sql";

const ATHLETE_ID = "38300000-0000-4000-8000-000000000001";

describe("Migration: RPE only on completed SessionLogs (#383)", { timeout: 30_000 }, () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  let orgId: string;

  async function logSession(completed: boolean, rpe: number | null): Promise<string> {
    const session = await db.trainingSession.create({
      data: {
        orgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-11-02T09:00:00.000Z"),
        athleteId: ATHLETE_ID,
      },
    });
    const log = await db.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId: ATHLETE_ID,
        completed,
        rpe,
        distanceM: 3000,
        performedAt: new Date("2026-11-02T09:00:00.000Z"),
      },
    });
    return log.id;
  }

  beforeEach(async () => {
    await db.user.create({ data: { id: ATHLETE_ID, email: "rpe-migration@example.test" } });
    const org = await db.organization.create({
      data: { name: `rpe-migration-club-${Date.now()}`, timezone: "Europe/Madrid" },
    });
    orgId = org.id;
  });

  afterEach(async () => {
    await db.trainingSession.deleteMany({ where: { orgId } });
    await db.organization.deleteMany({ where: { id: orgId } });
    await db.user.deleteMany({ where: { id: ATHLETE_ID } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("clears the RPE of incomplete logs and keeps the RPE of completed ones", async () => {
    const incompleteId = await logSession(false, 6);
    const completedId = await logSession(true, 7);

    await db.$executeRawUnsafe(readFileSync(join(process.cwd(), MIGRATION_PATH), "utf8"));

    const incomplete = await db.sessionLog.findUniqueOrThrow({ where: { id: incompleteId } });
    const completed = await db.sessionLog.findUniqueOrThrow({ where: { id: completedId } });
    // Only the RPE changes: the log stays incomplete and keeps its distance
    expect(incomplete).toMatchObject({ completed: false, rpe: null, distanceM: 3000 });
    expect(completed).toMatchObject({ completed: true, rpe: 7, distanceM: 3000 });
  });
});
