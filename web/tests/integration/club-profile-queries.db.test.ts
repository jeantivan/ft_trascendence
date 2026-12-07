// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { getClubProfile, listClubProfileMembers } from "@/lib/org/club-profile-queries";

// These tests delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const MANAGER_ID = "c0de0000-0000-4000-8000-000000000001";
const ATHLETE_ID = "c0de0000-0000-4000-8000-000000000002";
const OTHER_ATHLETE_ID = "c0de0000-0000-4000-8000-000000000003";
const OUTSIDER_ID = "c0de0000-0000-4000-8000-000000000004";
const ORG_ID = "c0de0000-0000-4000-8000-000000000010";
const OTHER_ORG_ID = "c0de0000-0000-4000-8000-000000000011";
const ALL_USER_IDS = [MANAGER_ID, ATHLETE_ID, OTHER_ATHLETE_ID, OUTSIDER_ID];

// Friday 2026-12-04, midday UTC. In Europe/Madrid (CET, UTC+1) its week starts on Monday
// 2026-11-30 and the 6-week window goes from Monday 2026-10-26 00:00 (2026-10-25T23:00Z)
// to Monday 2026-12-07 00:00 (2026-12-06T23:00Z)
const NOW = new Date("2026-12-04T12:00:00Z");

describe("club profile queries", () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  // A free session of the Athlete in a club, with one log on it (a session holds one log per Athlete)
  async function addLog(
    orgId: string,
    athleteId: string,
    log: { completed: boolean; distanceM: number | null; performedAt: string; rpe?: number },
  ) {
    const session = await db.trainingSession.create({
      data: {
        orgId,
        athleteId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date(log.performedAt),
      },
    });
    await db.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId,
        completed: log.completed,
        distanceM: log.distanceM,
        rpe: log.rpe ?? null,
        performedAt: new Date(log.performedAt),
      },
    });
  }

  async function createClub(statsPublic: { athlete: boolean; manager?: boolean }) {
    await db.user.createMany({
      data: [
        {
          id: MANAGER_ID,
          email: "cp-manager@example.test",
          nick: "Ana",
          image: "/api/files/ana",
          statsPublic: statsPublic.manager ?? false,
        },
        { id: ATHLETE_ID, email: "cp-athlete@example.test", nick: "Carlos", statsPublic: statsPublic.athlete },
        { id: OTHER_ATHLETE_ID, email: "cp-other@example.test", nick: "Berta" },
        { id: OUTSIDER_ID, email: "cp-outsider@example.test", nick: "Fuera" },
      ],
    });
    await db.organization.create({
      data: {
        id: ORG_ID,
        name: "Club Profile Test",
        timezone: "Europe/Madrid",
        memberships: {
          create: [
            { userId: MANAGER_ID, role: "manager" },
            { userId: ATHLETE_ID, role: "athlete" },
            { userId: OTHER_ATHLETE_ID, role: "athlete" },
          ],
        },
      },
    });
    await db.organization.create({
      data: {
        id: OTHER_ORG_ID,
        name: "Otro Club Profile Test",
        timezone: "Europe/Madrid",
        memberships: { create: [{ userId: OUTSIDER_ID, role: "athlete" }] },
      },
    });
  }

  afterEach(async () => {
    // Sessions first: a club with sessions cannot be deleted (Restrict). Their logs go with them
    await db.trainingSession.deleteMany({ where: { orgId: { in: [ORG_ID, OTHER_ORG_ID] } } });
    await db.organization.deleteMany({ where: { id: { in: [ORG_ID, OTHER_ORG_ID] } } });
    await db.user.deleteMany({ where: { id: { in: ALL_USER_IDS } } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  describe("listClubProfileMembers", () => {
    it("answers an empty list, not a database error, for a malformed club id", async () => {
      await createClub({ athlete: true });

      expect(await listClubProfileMembers("no-es-uuid", db)).toEqual([]);
    });

    it("lists only the members of that club, Managers first, with no email", async () => {
      await createClub({ athlete: true });

      const members = await listClubProfileMembers(ORG_ID, db);

      expect(members.map((m) => m.id)).toEqual(expect.arrayContaining([MANAGER_ID, ATHLETE_ID, OTHER_ATHLETE_ID]));
      expect(members).toHaveLength(3);
      expect(members[0]).toMatchObject({ id: MANAGER_ID, nick: "Ana", image: "/api/files/ana", role: "manager" });
      expect(members.map((m) => m.id)).not.toContain(OUTSIDER_ID);
      // Only these fields: no email, no statsPublic, nothing else leaves the query
      for (const member of members) {
        expect(Object.keys(member).sort()).toEqual(["id", "image", "joinedAt", "nick", "role"]);
      }
    });
  });

  describe("getClubProfile", () => {
    it("returns null when the target is not a member of that club", async () => {
      await createClub({ athlete: true });

      expect(await getClubProfile(ORG_ID, OUTSIDER_ID, MANAGER_ID, db, NOW)).toBeNull();
    });

    it("returns null, not a database error, for a malformed club or target id", async () => {
      await createClub({ athlete: true });

      expect(await getClubProfile("no-es-uuid", ATHLETE_ID, MANAGER_ID, db, NOW)).toBeNull();
      expect(await getClubProfile(ORG_ID, "no-es-uuid", MANAGER_ID, db, NOW)).toBeNull();
    });

    it("returns stats null, even with completed logs, when statsPublic is false", async () => {
      await createClub({ athlete: false });
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 5000, performedAt: "2026-12-02T08:00:00Z" });

      const profile = await getClubProfile(ORG_ID, ATHLETE_ID, MANAGER_ID, db, NOW);

      expect(profile).toMatchObject({ id: ATHLETE_ID, nick: "Carlos", role: "athlete", statsPublic: false, stats: null });
      expect(profile).not.toHaveProperty("email");
    });

    it("computes km, completed sessions and weekly frequency only from completed logs of that club", async () => {
      await createClub({ athlete: true });
      // Inside the 6 weeks, completed
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 5000, performedAt: "2026-12-02T08:00:00Z" });
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 10000, performedAt: "2026-11-10T08:00:00Z" });
      // Completed without distance: it counts as a session, not as metres
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: null, performedAt: "2026-11-03T08:00:00Z" });
      // Completed before the 6 weeks: in the totals, not in the frequency
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 8000, performedAt: "2026-10-20T08:00:00Z" });
      // Not completed: never counts, even with distance (and with an RPE that must never leak)
      await addLog(ORG_ID, ATHLETE_ID, {
        completed: false,
        distanceM: 3000,
        performedAt: "2026-12-01T08:00:00Z",
        rpe: 9,
      });
      // Another club
      await addLog(OTHER_ORG_ID, ATHLETE_ID, { completed: true, distanceM: 7000, performedAt: "2026-12-03T08:00:00Z" });
      // Another Athlete of the same club
      await addLog(ORG_ID, OTHER_ATHLETE_ID, { completed: true, distanceM: 4000, performedAt: "2026-12-03T08:00:00Z" });

      const profile = await getClubProfile(ORG_ID, ATHLETE_ID, MANAGER_ID, db, NOW);

      expect(profile?.statsPublic).toBe(true);
      expect(profile?.stats).toEqual({
        totalDistanceM: 23000,
        completedSessionsCount: 4,
        // 3 completed sessions in the 6 weeks / 6
        weeklyFrequency: 0.5,
      });
      // Nothing about RPE or Feedback in the answer
      expect(JSON.stringify(profile)).not.toMatch(/rpe|feedback/i);
    });

    it("counts the 6 club weeks from Monday 00:00 in the club time zone, both ends", async () => {
      await createClub({ athlete: true });
      // One second before the window starts (Monday 2026-10-26 00:00 Madrid): out
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 1000, performedAt: "2026-10-25T22:59:59Z" });
      // Exactly when it starts: in
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 1000, performedAt: "2026-10-25T23:00:00Z" });
      // One second before it ends (Monday 2026-12-07 00:00 Madrid): in
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 1000, performedAt: "2026-12-06T22:59:59Z" });
      // Exactly when it ends: out
      await addLog(ORG_ID, ATHLETE_ID, { completed: true, distanceM: 1000, performedAt: "2026-12-06T23:00:00Z" });

      const profile = await getClubProfile(ORG_ID, ATHLETE_ID, MANAGER_ID, db, NOW);

      expect(profile?.stats?.completedSessionsCount).toBe(4);
      expect(profile?.stats?.weeklyFrequency).toBeCloseTo(2 / 6);
    });

    it("also gives stats to a Manager who opted in, and none to one who did not", async () => {
      await createClub({ athlete: false, manager: true });
      await addLog(ORG_ID, MANAGER_ID, { completed: true, distanceM: 6000, performedAt: "2026-12-02T08:00:00Z" });

      const optedIn = await getClubProfile(ORG_ID, MANAGER_ID, ATHLETE_ID, db, NOW);
      expect(optedIn).toMatchObject({ role: "manager", statsPublic: true });
      expect(optedIn?.stats).toEqual({ totalDistanceM: 6000, completedSessionsCount: 1, weeklyFrequency: 1 / 6 });

      await db.user.update({ where: { id: MANAGER_ID }, data: { statsPublic: false } });
      const optedOut = await getClubProfile(ORG_ID, MANAGER_ID, ATHLETE_ID, db, NOW);
      expect(optedOut?.stats).toBeNull();
    });

    it("gives zeros, not null, to a member with stats on and no logs", async () => {
      await createClub({ athlete: true });

      const profile = await getClubProfile(ORG_ID, ATHLETE_ID, MANAGER_ID, db, NOW);

      expect(profile?.stats).toEqual({ totalDistanceM: 0, completedSessionsCount: 0, weeklyFrequency: 0 });
    });

    it("flags the own profile, whatever the case of the ids", async () => {
      await createClub({ athlete: false });

      const own = await getClubProfile(ORG_ID, ATHLETE_ID, ATHLETE_ID.toUpperCase(), db, NOW);
      const other = await getClubProfile(ORG_ID, ATHLETE_ID.toUpperCase(), MANAGER_ID, db, NOW);

      expect(own?.isOwnProfile).toBe(true);
      expect(other?.isOwnProfile).toBe(false);
      expect(other?.id).toBe(ATHLETE_ID);
    });
  });
});
