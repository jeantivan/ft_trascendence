// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient, type SessionOrigin } from "@/generated/prisma/client";
import { calculateVolumeTrend } from "@/lib/analytics/volume-trend";
import { getAthleteWeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { seededRandom } from "../../prisma/seed/random";
import { ensureSessionHistory } from "../../prisma/seed/session-history";
import { generateSessionHistory, maxSessionCount, sessionId } from "../../prisma/seed/session-logs";

// These tests create and delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const ATHLETE_ID = "36300000-0000-4000-8000-000000000001";
const OTHER_ATHLETE_ID = "36300000-0000-4000-8000-000000000002";

describe("Integration: getAthleteWeeklyEvolution (#363)", { timeout: 30_000 }, () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  let orgId: string;
  let otherOrgIds: string[] = [];

  async function createOtherClub(timezone = "Europe/Madrid"): Promise<string> {
    const org = await db.organization.create({
      data: { name: `weekly-evolution-other-${otherOrgIds.length}-${Date.now()}`, timezone },
    });
    otherOrgIds.push(org.id);
    return org.id;
  }

  async function logSession(
    performedAt: string,
    options: {
      inOrgId?: string;
      athleteId?: string;
      completed?: boolean;
      distanceM?: number | null;
      rpe?: number | null;
      origin?: SessionOrigin;
      groupId?: string | null;
    } = {},
  ) {
    const athleteId = options.athleteId ?? ATHLETE_ID;
    const origin = options.origin ?? "free";
    const session = await db.trainingSession.create({
      data: {
        orgId: options.inOrgId ?? orgId,
        origin,
        sessionType: "rodaje",
        scheduledAt: new Date(performedAt),
        athleteId: origin === "template" ? null : athleteId,
        groupId: origin === "template" ? (options.groupId ?? null) : null,
      },
    });
    await db.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId,
        completed: options.completed ?? true,
        rpe: options.rpe === undefined ? 5 : options.rpe,
        distanceM: options.distanceM === undefined ? 5000 : options.distanceM,
        performedAt: new Date(performedAt),
      },
    });
  }

  beforeEach(async () => {
    await db.user.create({ data: { id: ATHLETE_ID, email: "weekly-evolution-a@example.test" } });
    await db.user.create({ data: { id: OTHER_ATHLETE_ID, email: "weekly-evolution-b@example.test" } });
    const org = await db.organization.create({
      data: { name: `weekly-evolution-club-${Date.now()}`, timezone: "Europe/Madrid" },
    });
    orgId = org.id;
  });

  afterEach(async () => {
    const allOrgIds = [orgId, ...otherOrgIds];
    await db.trainingSession.deleteMany({ where: { orgId: { in: allOrgIds } } });
    await db.organization.deleteMany({ where: { id: { in: allOrgIds } } });
    otherOrgIds = [];
    await db.user.deleteMany({ where: { id: { in: [ATHLETE_ID, OTHER_ATHLETE_ID] } } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("returns 6 empty chronological weeks when the Athlete has no logs", async () => {
    const evolution = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T12:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(evolution.weeks).toEqual([
      { weekStart: "2026-09-28", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-05", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-12", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-19", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-26", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-11-02", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    ]);
    expect(evolution.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 0,
      completedSessionsCount: 0,
      averageRpe: null,
    });
    expect(evolution.weeklyFrequency).toBe(0);
    expect(evolution.volumeTrend).toEqual({
      currentWeekMeters: 0,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
  });

  it("splits weeks at Monday 00:00 in organization.timezone across autumn and spring DST transitions", async () => {
    // Autumn DST (Europe/Madrid): Sunday 25 Oct 2026 -> week 2026-10-19 lasts 169h.
    // 1ms before oldest week (Mon 28 Sep 00:00 CEST = 27 Sep 22:00Z): excluded
    await logSession("2026-09-27T21:59:59.999Z", { distanceM: 9000, rpe: 9 });
    // Exact start of week 0 (2026-09-28)
    await logSession("2026-09-27T22:00:00.000Z", { distanceM: 1000, rpe: 4 });
    // Exact start of week 3 (Mon 19 Oct 00:00 CEST = 18 Oct 22:00Z)
    await logSession("2026-10-18T22:00:00.000Z", { distanceM: 2000, rpe: 5 });
    // 1ms before Mon 26 Oct 00:00 CET (25 Oct 23:00Z) -> still week 3
    await logSession("2026-10-25T22:59:59.999Z", { distanceM: 500, rpe: 7 });
    // Exact start of week 4 (Mon 26 Oct 00:00 CET = 25 Oct 23:00Z)
    await logSession("2026-10-25T23:00:00.000Z", { distanceM: 3000, rpe: 6 });
    // Exact end of week 5 (Mon 9 Nov 00:00 CET = 8 Nov 23:00Z): excluded
    await logSession("2026-11-08T23:00:00.000Z", { distanceM: 7777, rpe: 10 });

    const autumn = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T12:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(autumn.weeks).toEqual([
      { weekStart: "2026-09-28", volumeMeters: 1000, completedSessionsCount: 1, averageRpe: 4 },
      { weekStart: "2026-10-05", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-12", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
      { weekStart: "2026-10-19", volumeMeters: 2500, completedSessionsCount: 2, averageRpe: 6 },
      { weekStart: "2026-10-26", volumeMeters: 3000, completedSessionsCount: 1, averageRpe: 6 },
      { weekStart: "2026-11-02", volumeMeters: 0, completedSessionsCount: 0, averageRpe: null },
    ]);

    // Spring DST (Europe/Madrid): Sunday 29 Mar 2026 -> week 2026-03-23 lasts 167h.
    // Mon 23 Mar 00:00 CET = 22 Mar 23:00Z; Mon 30 Mar 00:00 CEST = 29 Mar 22:00Z.
    await logSession("2026-03-29T21:59:59.999Z", { distanceM: 4000, rpe: 5 }); // week 2026-03-23
    await logSession("2026-03-29T22:00:00.000Z", { distanceM: 4500, rpe: 7 }); // week 2026-03-30

    const spring = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-04-01T12:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(spring.weeks[4]).toEqual({
      weekStart: "2026-03-23",
      volumeMeters: 4000,
      completedSessionsCount: 1,
      averageRpe: 5,
    });
    expect(spring.weeks[5]).toEqual({
      weekStart: "2026-03-30",
      volumeMeters: 4500,
      completedSessionsCount: 1,
      averageRpe: 7,
    });
    expect(spring.volumeTrend.volumeAlertTriggered).toBe(true);
  });

  it("groups weeks in west-of-UTC club timezones (America/New_York)", async () => {
    const nyOrgId = await createOtherClub("America/New_York");
    // Mon 2026-10-12 03:59:59.999Z is Sun 2026-10-11 23:59:59.999 EDT -> week 2026-10-05
    await logSession("2026-10-12T03:59:59.999Z", { inOrgId: nyOrgId, distanceM: 6000, rpe: 5 });
    // Mon 2026-10-12 04:00:00.000Z is Mon 2026-10-12 00:00:00.000 EDT -> week 2026-10-12
    await logSession("2026-10-12T04:00:00.000Z", { inOrgId: nyOrgId, distanceM: 7000, rpe: 7 });

    const evolution = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId: nyOrgId,
      referenceDate: new Date("2026-10-14T12:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(evolution.weeks[4]).toEqual({
      weekStart: "2026-10-05",
      volumeMeters: 6000,
      completedSessionsCount: 1,
      averageRpe: 5,
    });
    expect(evolution.weeks[5]).toEqual({
      weekStart: "2026-10-12",
      volumeMeters: 7000,
      completedSessionsCount: 1,
      averageRpe: 7,
    });
  });

  it("filters strictly by session.orgId and athleteId, and includes all SessionOrigins of the club", async () => {
    const otherClubId = await createOtherClub("Europe/Madrid");
    const group = await db.group.create({ data: { orgId, name: "weekly-evolution-group" } });

    await logSession("2026-11-02T10:00:00.000Z", { origin: "template", groupId: group.id, distanceM: 4000, rpe: 5 });
    await logSession("2026-11-03T10:00:00.000Z", { origin: "customized", distanceM: 3000, rpe: 7 });
    await logSession("2026-11-04T10:00:00.000Z", { origin: "free", distanceM: 2000, rpe: 6 });
    // Same athlete, different club: must NOT be counted
    await logSession("2026-11-04T14:00:00.000Z", { inOrgId: otherClubId, distanceM: 50000, rpe: 10 });
    // Different athlete, same club: must NOT be counted
    await logSession("2026-11-04T16:00:00.000Z", { athleteId: OTHER_ATHLETE_ID, distanceM: 40000, rpe: 10 });

    const evolution = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T18:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(evolution.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 9000,
      completedSessionsCount: 3,
      averageRpe: 6,
    });
    expect(evolution.weeklyFrequency).toBe(0.5);
  });

  it("excludes completed:false from volume, completed count and averageRpe, and ignores null/zero/negative distances", async () => {
    // Incomplete with RPE: the app does not allow it (#142), but a direct write still can
    await logSession("2026-11-02T09:00:00.000Z", { completed: false, distanceM: 8000, rpe: 8 });
    await logSession("2026-11-02T15:00:00.000Z", { completed: true, distanceM: null, rpe: null });
    await logSession("2026-11-03T09:00:00.000Z", { completed: true, distanceM: 0, rpe: 4 });
    await logSession("2026-11-03T15:00:00.000Z", { completed: true, distanceM: -1000, rpe: null });
    await logSession("2026-11-04T09:00:00.000Z", { completed: true, distanceM: 6000, rpe: 6 });

    const withRpe = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T18:00:00.000Z"),
      includeRpe: true,
      db,
    });

    // RPE of completed logs: 4, 6 -> mean 5 (the 8 of the incomplete log does not count)
    expect(withRpe.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 6000,
      completedSessionsCount: 4,
      averageRpe: 5,
    });

    const withoutRpe = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T18:00:00.000Z"),
      includeRpe: false,
      db,
    });

    expect(withoutRpe.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 6000,
      completedSessionsCount: 4,
      averageRpe: null,
    });
    expect(withoutRpe.weeks.every((w) => w.averageRpe === null)).toBe(true);
  });

  it("returns averageRpe: null for weeks whose logs all have rpe: null even when includeRpe is true", async () => {
    await logSession("2026-11-03T10:00:00.000Z", { completed: true, distanceM: 5000, rpe: null });

    const evolution = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate: new Date("2026-11-04T12:00:00.000Z"),
      includeRpe: true,
      db,
    });

    expect(evolution.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 5000,
      completedSessionsCount: 1,
      averageRpe: null,
    });
  });

  it("matches calculateVolumeTrend (#145) across exact 10%, >10%, negative delta, and zero previous week", async () => {
    const ref = new Date("2026-10-22T10:00:00.000Z");

    // Case 1: previous week 0 m, current week 5000 m
    await logSession("2026-10-21T10:00:00.000Z", { distanceM: 5000 });
    const zeroPrev = await getAthleteWeeklyEvolution({ athleteId: ATHLETE_ID, orgId, referenceDate: ref, includeRpe: false, db });
    const zeroPrevExpected = await calculateVolumeTrend(ATHLETE_ID, ref, orgId, db);
    expect(zeroPrev.volumeTrend).toStrictEqual(zeroPrevExpected);
    expect(zeroPrev.volumeTrend).toStrictEqual({
      currentWeekMeters: 5000,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });

    // Case 2: previous week 5000 m, current week 5500 m (exact 10% -> no alert)
    await logSession("2026-10-14T10:00:00.000Z", { distanceM: 5000 });
    await logSession("2026-10-21T15:00:00.000Z", { distanceM: 500 });
    const exact10 = await getAthleteWeeklyEvolution({ athleteId: ATHLETE_ID, orgId, referenceDate: ref, includeRpe: false, db });
    const exact10Expected = await calculateVolumeTrend(ATHLETE_ID, ref, orgId, db);
    expect(exact10.volumeTrend).toStrictEqual(exact10Expected);
    expect(exact10.volumeTrend.volumeAlertTriggered).toBe(false);
    expect(exact10.volumeTrend.deltaPercent).toBe(10);

    // Case 3: +1 m -> strictly above 10% -> alert triggered
    await logSession("2026-10-21T18:00:00.000Z", { distanceM: 1 });
    const above10 = await getAthleteWeeklyEvolution({ athleteId: ATHLETE_ID, orgId, referenceDate: ref, includeRpe: false, db });
    const above10Expected = await calculateVolumeTrend(ATHLETE_ID, ref, orgId, db);
    expect(above10.volumeTrend).toStrictEqual(above10Expected);
    expect(above10.volumeTrend.volumeAlertTriggered).toBe(true);

    // Case 4: previous week exceeds current -> negative delta, no alert
    await logSession("2026-10-15T10:00:00.000Z", { distanceM: 5000 });
    const drop = await getAthleteWeeklyEvolution({ athleteId: ATHLETE_ID, orgId, referenceDate: ref, includeRpe: false, db });
    const dropExpected = await calculateVolumeTrend(ATHLETE_ID, ref, orgId, db);
    expect(drop.volumeTrend).toStrictEqual(dropExpected);
    expect(drop.volumeTrend.volumeAlertTriggered).toBe(false);
    expect(drop.volumeTrend.deltaPercent).toBeLessThan(0);
  });

  it("sees uncommitted logs when given a caller's transaction client", async () => {
    const evolution = await db.$transaction(async (tx) => {
      const session = await tx.trainingSession.create({
        data: {
          orgId,
          origin: "free",
          sessionType: "rodaje",
          scheduledAt: new Date("2026-11-03T10:00:00.000Z"),
          athleteId: ATHLETE_ID,
        },
      });
      await tx.sessionLog.create({
        data: {
          sessionId: session.id,
          athleteId: ATHLETE_ID,
          completed: true,
          rpe: 7,
          distanceM: 10500,
          performedAt: new Date("2026-11-03T10:00:00.000Z"),
        },
      });
      return getAthleteWeeklyEvolution({
        athleteId: ATHLETE_ID,
        orgId,
        referenceDate: new Date("2026-11-04T12:00:00.000Z"),
        includeRpe: true,
        db: tx,
      });
    });

    expect(evolution.currentWeek).toEqual({
      weekStart: "2026-11-02",
      volumeMeters: 10500,
      completedSessionsCount: 1,
      averageRpe: 7,
    });
  });

  it("matches every week of the 6-week demo seed (#226) and matches calculateVolumeTrend", async () => {
    // 6 weeks starting Monday 7 Sep 2026 -> weeks:
    // 2026-09-07, 2026-09-14, 2026-09-21, 2026-09-28, 2026-10-05, 2026-10-12.
    // All 6 weeks are in CEST (UTC+2) in Europe/Madrid, so every Monday 00:00 local is Sunday 22:00Z.
    const handWrittenWeeks = [
      { weekStart: "2026-09-07", start: new Date("2026-09-06T22:00:00.000Z"), end: new Date("2026-09-13T22:00:00.000Z") },
      { weekStart: "2026-09-14", start: new Date("2026-09-13T22:00:00.000Z"), end: new Date("2026-09-20T22:00:00.000Z") },
      { weekStart: "2026-09-21", start: new Date("2026-09-20T22:00:00.000Z"), end: new Date("2026-09-27T22:00:00.000Z") },
      { weekStart: "2026-09-28", start: new Date("2026-09-27T22:00:00.000Z"), end: new Date("2026-10-04T22:00:00.000Z") },
      { weekStart: "2026-10-05", start: new Date("2026-10-04T22:00:00.000Z"), end: new Date("2026-10-11T22:00:00.000Z") },
      { weekStart: "2026-10-12", start: new Date("2026-10-11T22:00:00.000Z"), end: new Date("2026-10-18T22:00:00.000Z") },
    ];

    const group = await db.group.create({ data: { orgId, name: "weekly-evolution-seed-group" } });
    const firstSessionNumber = 36301;
    const history = generateSessionHistory({
      athleteIds: [ATHLETE_ID, OTHER_ATHLETE_ID],
      orgId,
      groupId: group.id,
      start: new Date("2026-09-07T00:00:00.000Z"),
      random: seededRandom(42),
      firstSessionNumber,
    });
    const rangeIds = Array.from(
      { length: maxSessionCount(2) },
      (_, i) => sessionId(firstSessionNumber + i),
    );
    await ensureSessionHistory(db, {
      rangeIds,
      history,
      consent: { athleteIds: [ATHLETE_ID, OTHER_ATHLETE_ID], at: new Date("2026-09-07T00:00:00.000Z") },
    });

    const referenceDate = new Date("2026-10-16T12:00:00.000Z"); // Friday of week 6
    const withRpe = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate,
      includeRpe: true,
      db,
    });
    const withoutRpe = await getAthleteWeeklyEvolution({
      athleteId: ATHLETE_ID,
      orgId,
      referenceDate,
      includeRpe: false,
      db,
    });
    const expectedTrend = await calculateVolumeTrend(ATHLETE_ID, referenceDate, orgId, db);

    const athleteLogs = history.logs.filter((log) => log.athleteId === ATHLETE_ID);
    const expectedWeeks = handWrittenWeeks.map((window) => {
      const inWeek = athleteLogs.filter(
        (log) => log.performedAt >= window.start && log.performedAt < window.end,
      );
      const completed = inWeek.filter((log) => log.completed);
      const volumeMeters = completed.reduce((sum, log) => sum + (log.distanceM > 0 ? log.distanceM : 0), 0);
      // Only completed logs carry RPE (#142)
      let rpeSum = 0;
      let rpeCount = 0;
      for (const log of completed) {
        if (log.rpe !== null) {
          rpeSum += log.rpe;
          rpeCount++;
        }
      }
      const averageRpe = rpeCount > 0 ? rpeSum / rpeCount : null;
      return {
        weekStart: window.weekStart,
        volumeMeters,
        completedSessionsCount: completed.length,
        averageRpe,
      };
    });

    // Guard against degenerate empty seed
    const totalCompleted = expectedWeeks.reduce((sum, w) => sum + w.completedSessionsCount, 0);
    expect(totalCompleted).toBeGreaterThan(0);
    expect(expectedWeeks.every((w) => w.volumeMeters > 0)).toBe(true);

    expect(withRpe.weeks).toHaveLength(6);
    for (let i = 0; i < 6; i++) {
      expect(withRpe.weeks[i].weekStart).toBe(expectedWeeks[i].weekStart);
      expect(withRpe.weeks[i].volumeMeters).toBe(expectedWeeks[i].volumeMeters);
      expect(withRpe.weeks[i].completedSessionsCount).toBe(expectedWeeks[i].completedSessionsCount);
      const expectedRpe = expectedWeeks[i].averageRpe;
      if (expectedRpe === null) {
        expect(withRpe.weeks[i].averageRpe).toBeNull();
      } else {
        expect(withRpe.weeks[i].averageRpe).toBeCloseTo(expectedRpe, 10);
      }
      expect(withoutRpe.weeks[i]).toEqual({
        weekStart: expectedWeeks[i].weekStart,
        volumeMeters: expectedWeeks[i].volumeMeters,
        completedSessionsCount: expectedWeeks[i].completedSessionsCount,
        averageRpe: null,
      });
    }

    expect(withRpe.currentWeek).toEqual(withRpe.weeks[5]);
    expect(withRpe.weeklyFrequency).toBeCloseTo(totalCompleted / 6, 10);
    expect(withRpe.volumeTrend).toStrictEqual(expectedTrend);
    expect(withoutRpe.volumeTrend).toStrictEqual(expectedTrend);
  });

  it("throws Invalid date, missing club, and invalid timezone errors without leaking Athlete data", async () => {
    await expect(
      getAthleteWeeklyEvolution({
        athleteId: ATHLETE_ID,
        orgId,
        referenceDate: new Date("not-a-date"),
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow(new TypeError("Invalid date"));

    const missingOrgId = "36300000-0000-4000-8000-0000000000ff";
    await expect(
      getAthleteWeeklyEvolution({
        athleteId: ATHLETE_ID,
        orgId: missingOrgId,
        referenceDate: new Date("2026-11-04T12:00:00.000Z"),
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow(`Organization ${missingOrgId} not found`);

    const badTzOrgId = await createOtherClub("Madrid");
    await expect(
      getAthleteWeeklyEvolution({
        athleteId: ATHLETE_ID,
        orgId: badTzOrgId,
        referenceDate: new Date("2026-11-04T12:00:00.000Z"),
        includeRpe: true,
        db,
      }),
    ).rejects.toThrow(`Organization ${badTzOrgId} has an invalid timezone`);

    await expect(
      getAthleteWeeklyEvolution({
        athleteId: ATHLETE_ID,
        orgId: "not-a-uuid",
        referenceDate: new Date("2026-11-04T12:00:00.000Z"),
        includeRpe: false,
        db,
      }),
    ).rejects.toThrow("Organization not-a-uuid not found");

    await expect(calculateVolumeTrend(ATHLETE_ID, new Date("2026-11-04T12:00:00.000Z"), "not-a-uuid", db)).rejects.toThrow(
      "Organization not-a-uuid not found",
    );

    const malformedAthleteEvolution = await getAthleteWeeklyEvolution({
      athleteId: "not-a-uuid",
      orgId,
      referenceDate: new Date("2026-11-04T12:00:00.000Z"),
      includeRpe: true,
      db,
    });
    expect(malformedAthleteEvolution.weeks).toHaveLength(6);
    expect(malformedAthleteEvolution.weeklyFrequency).toBe(0);
    expect(
      await calculateVolumeTrend("not-a-uuid", new Date("2026-11-04T12:00:00.000Z"), orgId, db),
    ).toEqual({
      currentWeekMeters: 0,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    });
  });
});
