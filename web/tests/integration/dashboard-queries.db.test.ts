// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import type { Session } from "next-auth";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, type GlobalRole, type MembershipRole } from "@/generated/prisma/client";
import {
  getClubDashboardMetrics,
  getDashboardPageData,
  type DashboardQueriesDeps,
} from "@/lib/analytics/dashboard-queries";
import { getAthleteWeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { listAccessesToUser, recordAudit } from "@/lib/gdpr/audit";
import { getCurrentUser } from "@/lib/permissions/current-user";
import { PrismaCurrentUserRepository } from "@/lib/permissions/current-user-repository";
import { PrismaMembershipRepository } from "@/lib/permissions/membership-repository";
import { getOrgRole, type OrgRole } from "@/lib/permissions/org-role";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

class NotFoundSignal extends Error {
  constructor() {
    super("NEXT_NOT_FOUND");
  }
}

class ForbiddenSignal extends Error {
  constructor() {
    super("NEXT_FORBIDDEN");
  }
}

const mockAuth = vi.hoisted(() => vi.fn<() => Promise<Session | null>>());

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: mockAuth }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string): never => {
    throw new RedirectSignal(url);
  }),
  notFound: vi.fn((): never => {
    throw new NotFoundSignal();
  }),
  forbidden: vi.fn((): never => {
    throw new ForbiddenSignal();
  }),
}));

// These tests create and delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const ADMIN_ID = "36400000-0000-4000-8000-000000000001";
const MANAGER_ID = "36400000-0000-4000-8000-000000000002";
const OTHER_MANAGER_ID = "36400000-0000-4000-8000-000000000003";
const ATHLETE_A_ID = "36400000-0000-4000-8000-000000000004";
const ATHLETE_B_ID = "36400000-0000-4000-8000-000000000005";
const ATHLETE_C_ID = "36400000-0000-4000-8000-000000000006";
const ATHLETE_D_ID = "36400000-0000-4000-8000-000000000007";
const NO_CLUB_USER_ID = "36400000-0000-4000-8000-000000000008";
const OUTSIDER_ID = "36400000-0000-4000-8000-000000000009";
const EX_MEMBER_ID = "36400000-0000-4000-8000-000000000010";
const BLOCKED_USER_ID = "36400000-0000-4000-8000-000000000011";

const ALL_USER_IDS = [
  ADMIN_ID,
  MANAGER_ID,
  OTHER_MANAGER_ID,
  ATHLETE_A_ID,
  ATHLETE_B_ID,
  ATHLETE_C_ID,
  ATHLETE_D_ID,
  NO_CLUB_USER_ID,
  OUTSIDER_ID,
  EX_MEMBER_ID,
  BLOCKED_USER_ID,
];

const CLUB_A_ID = "36410000-0000-4000-8000-000000000001";
const CLUB_B_ID = "36410000-0000-4000-8000-000000000002";
const ALL_ORG_IDS = [CLUB_A_ID, CLUB_B_ID];

// Wednesday 2026-11-04 in Europe/Madrid (CET, UTC+1).
// 6-week window: Mon 2026-09-28 00:00 CEST (2026-09-27T22:00Z) .. Mon 2026-11-09 00:00 CET (2026-11-08T23:00Z)
const REFERENCE_DATE = new Date("2026-11-04T12:00:00.000Z");

describe("Integration: dashboard-queries (#364)", { timeout: 30_000 }, () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const currentUserRepo = new PrismaCurrentUserRepository(db);
  const membershipRepo = new PrismaMembershipRepository(db);

  const getCurrentUserFn = () => getCurrentUser(mockAuth, currentUserRepo);
  const getOrgRoleFn = (orgId: string, roles: readonly OrgRole[]) =>
    getOrgRole(orgId, roles, getCurrentUserFn, membershipRepo);

  const deps: DashboardQueriesDeps = {
    db,
    requireAuth: () => requireAuth(getCurrentUserFn),
    requireOrgRole: (orgId, roles) => requireOrgRole(orgId, roles, getOrgRoleFn),
    recordAudit,
    getAthleteWeeklyEvolution,
  };

  function signInAs(userId: string | null) {
    if (userId === null) {
      mockAuth.mockResolvedValue(null);
      return;
    }
    mockAuth.mockResolvedValue({
      user: { id: userId },
      expires: "2099-01-01T00:00:00.000Z",
    } as Session);
  }

  async function createUser(input: {
    id: string;
    email: string;
    nick?: string | null;
    roleGlobal?: GlobalRole;
    healthConsent?: boolean;
    blockedAt?: Date | null;
  }) {
    const consentAt = input.healthConsent ? new Date("2026-09-01T10:00:00.000Z") : null;
    return db.user.create({
      data: {
        id: input.id,
        email: input.email,
        nick: input.nick ?? null,
        roleGlobal: input.roleGlobal ?? "user",
        blockedAt: input.blockedAt ?? null,
        healthConsentAt: consentAt,
        healthConsentVersion: consentAt ? 1 : null,
      },
    });
  }

  async function createClub(input: {
    id: string;
    name: string;
    timezone?: string;
    members?: Array<{ userId: string; role: MembershipRole; joinedAt?: Date }>;
  }) {
    return db.organization.create({
      data: {
        id: input.id,
        name: input.name,
        timezone: input.timezone ?? "Europe/Madrid",
        ...(input.members && input.members.length > 0
          ? {
              memberships: {
                create: input.members.map((member) => ({
                  userId: member.userId,
                  role: member.role,
                  ...(member.joinedAt ? { joinedAt: member.joinedAt } : {}),
                })),
              },
            }
          : {}),
      },
    });
  }

  async function logSession(input: {
    orgId: string;
    athleteId: string;
    performedAt: string;
    completed?: boolean;
    distanceM?: number | null;
    rpe?: number | null;
  }) {
    const session = await db.trainingSession.create({
      data: {
        orgId: input.orgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date(input.performedAt),
        athleteId: input.athleteId,
      },
    });
    await db.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId: input.athleteId,
        completed: input.completed ?? true,
        distanceM: input.distanceM === undefined ? 5000 : input.distanceM,
        rpe: input.rpe === undefined ? null : input.rpe,
        performedAt: new Date(input.performedAt),
      },
    });
  }

  async function countTestAuditRows(): Promise<number> {
    return db.auditLog.count({
      where: {
        OR: [{ actorId: { in: ALL_USER_IDS } }, { subjectId: { in: ALL_USER_IDS } }],
      },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockResolvedValue(null);
  });

  afterEach(async () => {
    await db.auditLog.deleteMany({
      where: {
        OR: [{ actorId: { in: ALL_USER_IDS } }, { subjectId: { in: ALL_USER_IDS } }],
      },
    });
    await db.trainingSession.deleteMany({ where: { orgId: { in: ALL_ORG_IDS } } });
    await db.membership.deleteMany({
      where: {
        OR: [{ orgId: { in: ALL_ORG_IDS } }, { userId: { in: ALL_USER_IDS } }],
      },
    });
    await db.organization.deleteMany({ where: { id: { in: ALL_ORG_IDS } } });
    await db.user.deleteMany({ where: { id: { in: ALL_USER_IDS } } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  describe("unauthenticated and blocked actors", () => {
    it("redirects unauthenticated and blocked callers without writing AuditLog rows", async () => {
      await createUser({
        id: BLOCKED_USER_ID,
        email: "364-blocked@example.test",
        blockedAt: new Date("2026-10-01T10:00:00.000Z"),
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-club-a",
        members: [{ userId: BLOCKED_USER_ID, role: "athlete" }],
      });

      signInAs(null);
      await expect(getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps)).rejects.toMatchObject({
        url: "/auth/signed-out",
      });
      await expect(
        getClubDashboardMetrics(CLUB_A_ID, { referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toMatchObject({ url: "/auth/signed-out" });

      signInAs(BLOCKED_USER_ID);
      await expect(getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps)).rejects.toMatchObject({
        url: "/auth/signed-out?reason=blocked",
      });
      await expect(
        getClubDashboardMetrics(CLUB_A_ID, { referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toMatchObject({ url: "/auth/signed-out?reason=blocked" });

      expect(await countTestAuditRows()).toBe(0);
    });
  });

  describe("Admin (roleGlobal: admin)", () => {
    it("returns status admin on getDashboardPageData and throws ForbiddenSignal on getClubDashboardMetrics even with an Athlete membership", async () => {
      await createUser({
        id: ADMIN_ID,
        email: "364-admin@example.test",
        nick: "Admin",
        roleGlobal: "admin",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-admin-club",
        members: [{ userId: ADMIN_ID, role: "athlete" }],
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ADMIN_ID,
        performedAt: "2026-11-03T10:00:00.000Z",
        distanceM: 7000,
        rpe: 6,
      });

      signInAs(ADMIN_ID);

      await expect(getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps)).resolves.toEqual({
        status: "admin",
      });
      await expect(
        getDashboardPageData({ orgId: CLUB_A_ID, referenceDate: REFERENCE_DATE }, deps),
      ).resolves.toEqual({ status: "admin" });

      await expect(
        getClubDashboardMetrics(CLUB_A_ID, { referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(ForbiddenSignal);

      expect(await countTestAuditRows()).toBe(0);
    });
  });

  describe("User without clubs", () => {
    it("returns status no-club when no orgId is requested and throws NotFoundSignal for another club's orgId", async () => {
      await createUser({ id: NO_CLUB_USER_ID, email: "364-noclub@example.test", nick: "SinClub" });
      await createUser({ id: MANAGER_ID, email: "364-mgr-noclub@example.test", nick: "Coach" });
      await createClub({
        id: CLUB_A_ID,
        name: "364-foreign-club",
        members: [{ userId: MANAGER_ID, role: "manager" }],
      });

      signInAs(NO_CLUB_USER_ID);

      await expect(getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps)).resolves.toEqual({
        status: "no-club",
      });

      await expect(
        getDashboardPageData({ orgId: CLUB_A_ID, referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      await expect(
        getClubDashboardMetrics(CLUB_A_ID, { referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      expect(await countTestAuditRows()).toBe(0);
    });
  });

  describe("Athlete", () => {
    it("returns real 6-week evolution with averageRpe when healthConsentAt is set and writes 0 AuditLog rows", async () => {
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-athlete-consent@example.test",
        nick: "Ana",
        healthConsent: true,
      });
      await createUser({
        id: ATHLETE_B_ID,
        email: "364-athlete-peer@example.test",
        nick: "Bruno",
        healthConsent: true,
      });
      await createUser({
        id: OUTSIDER_ID,
        email: "364-outsider@example.test",
        nick: "Fuera",
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-club-alpha",
        members: [
          { userId: ATHLETE_A_ID, role: "athlete" },
          { userId: ATHLETE_B_ID, role: "athlete" },
        ],
      });
      await createClub({
        id: CLUB_B_ID,
        name: "364-club-beta",
        members: [{ userId: OUTSIDER_ID, role: "athlete" }],
      });

      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-10-28T09:00:00.000Z",
        distanceM: 8000,
        rpe: 5,
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T09:00:00.000Z",
        distanceM: 10000,
        rpe: 7,
      });
      // Same athlete in another club: must not leak into Club A
      await logSession({
        orgId: CLUB_B_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T18:00:00.000Z",
        distanceM: 40000,
        rpe: 10,
      });

      signInAs(ATHLETE_A_ID);

      const pageData = await getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps);
      expect(pageData.status).toBe("athlete");
      if (pageData.status !== "athlete") {
        throw new Error("Expected athlete page data");
      }
      expect(pageData.activeClub).toEqual({
        id: CLUB_A_ID,
        name: "364-club-alpha",
        role: "athlete",
        timezone: "Europe/Madrid",
      });
      expect(pageData.hasHealthConsent).toBe(true);
      expect(pageData.athleteId).toBe(ATHLETE_A_ID);
      expect(pageData.evolution.weeks[4]).toEqual({
        weekStart: "2026-10-26",
        volumeMeters: 8000,
        completedSessionsCount: 1,
        averageRpe: 5,
      });
      expect(pageData.evolution.weeks[5]).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 10000,
        completedSessionsCount: 1,
        averageRpe: 7,
      });
      expect(pageData.evolution.volumeTrend).toEqual({
        currentWeekMeters: 10000,
        previousWeekMeters: 8000,
        deltaPercent: 25,
        volumeAlertTriggered: true,
      });

      const directMetrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(directMetrics).toEqual({
        role: "athlete",
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        hasHealthConsent: true,
        evolution: pageData.evolution,
      });

      // Anti-enumeration: another Athlete's athleteId or another club's orgId -> 404
      await expect(
        getDashboardPageData({ orgId: CLUB_A_ID, athleteId: ATHLETE_B_ID, referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);
      await expect(
        getClubDashboardMetrics(CLUB_A_ID, { athleteId: ATHLETE_B_ID, referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);
      await expect(
        getDashboardPageData({ orgId: CLUB_B_ID, referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);
      await expect(
        getClubDashboardMetrics(CLUB_B_ID, { referenceDate: REFERENCE_DATE }, deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      expect(await countTestAuditRows()).toBe(0);
    });

    it("omits averageRpe when healthConsentAt is null even if session_logs contain rpe values", async () => {
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-athlete-noconsent@example.test",
        nick: "SinConsent",
        healthConsent: false,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-club-noconsent",
        members: [{ userId: ATHLETE_A_ID, role: "athlete" }],
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T09:00:00.000Z",
        distanceM: 6000,
        rpe: 8,
      });

      signInAs(ATHLETE_A_ID);

      const pageData = await getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps);
      expect(pageData.status).toBe("athlete");
      if (pageData.status !== "athlete") {
        throw new Error("Expected athlete page data");
      }
      expect(pageData.hasHealthConsent).toBe(false);
      expect(pageData.evolution.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 6000,
        completedSessionsCount: 1,
        averageRpe: null,
      });
      expect(pageData.evolution.weeks.every((week) => week.averageRpe === null)).toBe(true);

      const directMetrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(directMetrics.role).toBe("athlete");
      expect(directMetrics.hasHealthConsent).toBe(false);
      expect(directMetrics.evolution?.weeks.every((week) => week.averageRpe === null)).toBe(true);

      expect(await countTestAuditRows()).toBe(0);
    });
  });

  describe("Manager", () => {
    it("lists active Athletes in deterministic order, excludes Managers, and defaults to the first Athlete", async () => {
      await createUser({ id: MANAGER_ID, email: "364-manager@example.test", nick: "Coach" });
      await createUser({ id: OTHER_MANAGER_ID, email: "364-other-mgr@example.test", nick: "CoCoach" });
      await createUser({ id: ATHLETE_A_ID, email: "364-zoe@example.test", nick: "Zoe" });
      await createUser({ id: ATHLETE_B_ID, email: "364-ana@example.test", nick: "Ana" });
      await createUser({ id: ATHLETE_C_ID, email: "364-bruno-1@example.test", nick: "Bruno" });
      await createUser({ id: ATHLETE_D_ID, email: "364-bruno-2@example.test", nick: "Bruno" });
      await createUser({ id: OUTSIDER_ID, email: "364-club-b@example.test", nick: "Ajeno" });

      await createClub({
        id: CLUB_A_ID,
        name: "364-manager-order-club",
        members: [
          { userId: MANAGER_ID, role: "manager", joinedAt: new Date("2026-08-01T10:00:00.000Z") },
          { userId: OTHER_MANAGER_ID, role: "manager", joinedAt: new Date("2026-08-02T10:00:00.000Z") },
          { userId: ATHLETE_D_ID, role: "athlete", joinedAt: new Date("2026-09-02T10:00:00.000Z") },
          { userId: ATHLETE_C_ID, role: "athlete", joinedAt: new Date("2026-09-02T10:00:00.000Z") },
          { userId: ATHLETE_B_ID, role: "athlete", joinedAt: new Date("2026-09-02T10:00:00.000Z") },
          { userId: ATHLETE_A_ID, role: "athlete", joinedAt: new Date("2026-09-01T10:00:00.000Z") },
        ],
      });
      await createClub({
        id: CLUB_B_ID,
        name: "364-other-club",
        members: [{ userId: OUTSIDER_ID, role: "athlete" }],
      });

      signInAs(MANAGER_ID);

      const pageData = await getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps);
      expect(pageData.status).toBe("manager");
      if (pageData.status !== "manager") {
        throw new Error("Expected manager page data");
      }

      // joinedAt asc (ATHLETE_A), then same joinedAt -> nick asc (Ana < Bruno), then email asc (bruno-1 < bruno-2)
      expect(pageData.athletes.map((athlete) => athlete.id)).toEqual([
        ATHLETE_A_ID,
        ATHLETE_B_ID,
        ATHLETE_C_ID,
        ATHLETE_D_ID,
      ]);
      expect(pageData.selectedAthlete?.id).toBe(ATHLETE_A_ID);
      expect(await countTestAuditRows()).toBe(0);
    });

    it("returns empty athletes, null selectedAthlete, and null evolution when club has 0 Athletes", async () => {
      await createUser({ id: MANAGER_ID, email: "364-solo-mgr@example.test", nick: "SoloCoach" });
      await createClub({
        id: CLUB_A_ID,
        name: "364-empty-athletes-club",
        members: [{ userId: MANAGER_ID, role: "manager" }],
      });

      signInAs(MANAGER_ID);

      const pageData = await getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps);
      expect(pageData).toEqual({
        status: "manager",
        clubs: [
          {
            id: CLUB_A_ID,
            name: "364-empty-athletes-club",
            role: "manager",
            timezone: "Europe/Madrid",
          },
        ],
        activeClub: {
          id: CLUB_A_ID,
          name: "364-empty-athletes-club",
          role: "manager",
          timezone: "Europe/Madrid",
        },
        role: "manager",
        orgId: CLUB_A_ID,
        athletes: [],
        selectedAthlete: null,
        hasHealthConsent: false,
        evolution: null,
      });

      const directMetrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(directMetrics).toEqual({
        role: "manager",
        orgId: CLUB_A_ID,
        athletes: [],
        selectedAthlete: null,
        hasHealthConsent: false,
        evolution: null,
      });

      expect(await countTestAuditRows()).toBe(0);
    });

    it("rejects Athlete from another club, ex-member, another Manager, or malformed UUID with NotFoundSignal and 0 AuditLog rows", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-reject@example.test", nick: "Coach" });
      await createUser({ id: OTHER_MANAGER_ID, email: "364-mgr-peer@example.test", nick: "PeerCoach" });
      await createUser({ id: OUTSIDER_ID, email: "364-foreign-athlete@example.test", nick: "Foreign" });
      await createUser({ id: EX_MEMBER_ID, email: "364-ex-member@example.test", nick: "ExMember" });

      await createClub({
        id: CLUB_A_ID,
        name: "364-reject-club-a",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: OTHER_MANAGER_ID, role: "manager" },
          { userId: EX_MEMBER_ID, role: "athlete" },
        ],
      });
      await createClub({
        id: CLUB_B_ID,
        name: "364-reject-club-b",
        members: [{ userId: OUTSIDER_ID, role: "athlete" }],
      });

      // Simulate Athlete leaving the club
      await db.membership.delete({
        where: { userId_orgId: { userId: EX_MEMBER_ID, orgId: CLUB_A_ID } },
      });

      signInAs(MANAGER_ID);

      for (const invalidTarget of [OUTSIDER_ID, EX_MEMBER_ID, OTHER_MANAGER_ID, "not-a-uuid"]) {
        await expect(
          getDashboardPageData(
            { orgId: CLUB_A_ID, athleteId: invalidTarget, referenceDate: REFERENCE_DATE },
            deps,
          ),
        ).rejects.toBeInstanceOf(NotFoundSignal);

        await expect(
          getClubDashboardMetrics(
            CLUB_A_ID,
            { athleteId: invalidTarget, referenceDate: REFERENCE_DATE },
            deps,
          ),
        ).rejects.toBeInstanceOf(NotFoundSignal);
      }

      expect(await countTestAuditRows()).toBe(0);
    });

    it("hides averageRpe and writes 0 AuditLog rows when Athlete lacks healthConsentAt even if DB session_logs have rpe", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-noconsent@example.test", nick: "Coach" });
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-ath-noconsent@example.test",
        nick: "SinConsent",
        healthConsent: false,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-mgr-noconsent-club",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: ATHLETE_A_ID, role: "athlete" },
        ],
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T10:00:00.000Z",
        distanceM: 9000,
        rpe: 9,
      });

      signInAs(MANAGER_ID);

      const metrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { athleteId: ATHLETE_A_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(metrics.role).toBe("manager");
      expect(metrics.hasHealthConsent).toBe(false);
      expect(metrics.evolution?.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 9000,
        completedSessionsCount: 1,
        averageRpe: null,
      });
      expect(metrics.evolution?.weeks.every((week) => week.averageRpe === null)).toBe(true);
      expect(await countTestAuditRows()).toBe(0);
    });

    it("writes 0 AuditLog rows when consented Athlete has only null RPE logs in window or RPE logs outside the 6-week window", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-nullrpe@example.test", nick: "Coach" });
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-ath-nullrpe@example.test",
        nick: "NullRpe",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-mgr-nullrpe-club",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: ATHLETE_A_ID, role: "athlete" },
        ],
      });

      // Inside 6-week window with rpe: null
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T10:00:00.000Z",
        distanceM: 5000,
        rpe: null,
      });
      // Outside 6-week window (before 2026-09-27T22:00:00.000Z) with rpe: 8
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-09-27T21:00:00.000Z",
        distanceM: 12000,
        rpe: 8,
      });

      signInAs(MANAGER_ID);

      const metrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { athleteId: ATHLETE_A_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(metrics.hasHealthConsent).toBe(true);
      expect(metrics.evolution?.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 5000,
        completedSessionsCount: 1,
        averageRpe: null,
      });
      expect(metrics.evolution?.weeks.every((week) => week.averageRpe === null)).toBe(true);
      expect(await countTestAuditRows()).toBe(0);
    });

    it("returns real averageRpe and writes exact AuditLog row without RPE values when consented Athlete has RPE logs in window", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-audit@example.test", nick: "Coach" });
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-ath-audit@example.test",
        nick: "Consentida",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-mgr-audit-club",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: ATHLETE_A_ID, role: "athlete" },
        ],
      });

      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-02T10:00:00.000Z",
        distanceM: 6000,
        rpe: 6,
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-04T10:00:00.000Z",
        distanceM: 4000,
        rpe: 8,
      });

      signInAs(MANAGER_ID);

      const pageData = await getDashboardPageData(
        { orgId: CLUB_A_ID, athleteId: ATHLETE_A_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(pageData.status).toBe("manager");
      if (pageData.status !== "manager") {
        throw new Error("Expected manager page data");
      }
      expect(pageData.hasHealthConsent).toBe(true);
      expect(pageData.evolution?.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 10000,
        completedSessionsCount: 2,
        averageRpe: 7,
      });

      const directMetrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { athleteId: ATHLETE_A_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(directMetrics.role).toBe("manager");
      expect(directMetrics.evolution).toEqual(pageData.evolution);

      const auditRows = await db.auditLog.findMany({
        where: { subjectId: ATHLETE_A_ID },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      expect(auditRows).toHaveLength(2);
      for (const row of auditRows) {
        expect(row).toMatchObject({
          actorId: MANAGER_ID,
          actorRole: "manager",
          subjectId: ATHLETE_A_ID,
          action: "read",
          resource: "session_log",
          resourceId: null,
        });
        expect(JSON.stringify({ ...row, id: row.id.toString() })).not.toMatch(/rpe/i);
      }

      const accesses = await listAccessesToUser(db, ATHLETE_A_ID);
      expect(accesses).toHaveLength(2);
      for (const access of accesses) {
        expect(access).toEqual({
          created_at: expect.any(String),
          action: "read",
          resource: "session_log",
          actor_role: "manager",
        });
        expect(JSON.stringify(access)).not.toMatch(/rpe/i);
      }
    });

    it("selects a non-default Athlete by athleteId and isolates RPE and AuditLog strictly to the active club", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-iso@example.test", nick: "Coach" });
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-ath-first@example.test",
        nick: "Primera",
        healthConsent: true,
      });
      await createUser({
        id: ATHLETE_B_ID,
        email: "364-ath-second@example.test",
        nick: "Segunda",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-iso-club-a",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: ATHLETE_A_ID, role: "athlete", joinedAt: new Date("2026-09-01T10:00:00.000Z") },
          { userId: ATHLETE_B_ID, role: "athlete", joinedAt: new Date("2026-09-02T10:00:00.000Z") },
        ],
      });
      await createClub({
        id: CLUB_B_ID,
        name: "364-iso-club-b",
        members: [{ userId: ATHLETE_B_ID, role: "athlete" }],
      });

      // Default athlete has RPE in Club A; second athlete has null RPE in Club A and RPE 9 only in Club B
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T09:00:00.000Z",
        distanceM: 8000,
        rpe: 8,
      });
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_B_ID,
        performedAt: "2026-11-03T10:00:00.000Z",
        distanceM: 5000,
        rpe: null,
      });
      await logSession({
        orgId: CLUB_B_ID,
        athleteId: ATHLETE_B_ID,
        performedAt: "2026-11-03T18:00:00.000Z",
        distanceM: 14000,
        rpe: 9,
      });

      signInAs(MANAGER_ID);

      const pageData = await getDashboardPageData(
        { orgId: CLUB_A_ID, athleteId: ATHLETE_B_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(pageData.status).toBe("manager");
      if (pageData.status !== "manager" || pageData.selectedAthlete === null) {
        throw new Error("Expected manager page data with selected athlete");
      }

      expect(pageData.selectedAthlete.id).toBe(ATHLETE_B_ID);
      expect(pageData.evolution.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 5000,
        completedSessionsCount: 1,
        averageRpe: null,
      });
      expect(pageData.evolution.weeks.every((week) => week.averageRpe === null)).toBe(true);
      expect(await countTestAuditRows()).toBe(0);
    });

    it("writes AuditLog when consented Athlete has RPE only in an older week of the 6-week window", async () => {
      await createUser({ id: MANAGER_ID, email: "364-mgr-oldrpe@example.test", nick: "Coach" });
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-ath-oldrpe@example.test",
        nick: "Antigua",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-oldrpe-club",
        members: [
          { userId: MANAGER_ID, role: "manager" },
          { userId: ATHLETE_A_ID, role: "athlete" },
        ],
      });

      // Oldest week of the 6-week window (weekStart 2026-09-28), completed session
      // with RPE 6: RPE only exists on completed Sessions (#142)
      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-09-29T10:00:00.000Z",
        completed: true,
        distanceM: 7000,
        rpe: 6,
      });

      signInAs(MANAGER_ID);

      const metrics = await getClubDashboardMetrics(
        CLUB_A_ID,
        { athleteId: ATHLETE_A_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(metrics.role).toBe("manager");
      if (metrics.role !== "manager" || metrics.evolution === null) {
        throw new Error("Expected manager metrics with evolution");
      }

      expect(metrics.evolution.weeks[0]).toEqual({
        weekStart: "2026-09-28",
        volumeMeters: 7000,
        completedSessionsCount: 1,
        averageRpe: 6,
      });
      expect(metrics.evolution.currentWeek.averageRpe).toBeNull();

      const auditRows = await db.auditLog.findMany({
        where: { subjectId: ATHLETE_A_ID },
      });
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toMatchObject({
        actorId: MANAGER_ID,
        actorRole: "manager",
        subjectId: ATHLETE_A_ID,
        action: "read",
        resource: "session_log",
        resourceId: null,
      });
    });
  });

  describe("Multi-club membership switching", () => {
    it("switches between Athlete and Manager views across clubs via orgId without leaking metrics or athletes", async () => {
      await createUser({
        id: ATHLETE_A_ID,
        email: "364-dual-role@example.test",
        nick: "Dual",
        healthConsent: true,
      });
      await createUser({
        id: ATHLETE_B_ID,
        email: "364-club-b-runner@example.test",
        nick: "CorredorB",
        healthConsent: true,
      });
      await createClub({
        id: CLUB_A_ID,
        name: "364-alpha-club",
        timezone: "Europe/Madrid",
        members: [{ userId: ATHLETE_A_ID, role: "athlete" }],
      });
      await createClub({
        id: CLUB_B_ID,
        name: "364-beta-club",
        timezone: "America/Mexico_City",
        members: [
          { userId: ATHLETE_A_ID, role: "manager" },
          { userId: ATHLETE_B_ID, role: "athlete" },
        ],
      });

      await logSession({
        orgId: CLUB_A_ID,
        athleteId: ATHLETE_A_ID,
        performedAt: "2026-11-03T09:00:00.000Z",
        distanceM: 8000,
        rpe: 5,
      });
      await logSession({
        orgId: CLUB_B_ID,
        athleteId: ATHLETE_B_ID,
        performedAt: "2026-11-03T15:00:00.000Z",
        distanceM: 11000,
        rpe: 7,
      });

      signInAs(ATHLETE_A_ID);

      // Default club (alphabetical: 364-alpha-club) -> Athlete view, 0 AuditLog
      const defaultPage = await getDashboardPageData({ referenceDate: REFERENCE_DATE }, deps);
      expect(defaultPage.status).toBe("athlete");
      if (defaultPage.status !== "athlete") {
        throw new Error("Expected athlete view on default club");
      }
      expect(defaultPage.clubs).toEqual([
        { id: CLUB_A_ID, name: "364-alpha-club", role: "athlete", timezone: "Europe/Madrid" },
        { id: CLUB_B_ID, name: "364-beta-club", role: "manager", timezone: "America/Mexico_City" },
      ]);
      expect(defaultPage.activeClub.id).toBe(CLUB_A_ID);
      expect(defaultPage.evolution.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 8000,
        completedSessionsCount: 1,
        averageRpe: 5,
      });
      expect(await countTestAuditRows()).toBe(0);

      // As Athlete in Club A, requesting Club B's athleteId must fail with 404
      await expect(
        getDashboardPageData(
          { orgId: CLUB_A_ID, athleteId: ATHLETE_B_ID, referenceDate: REFERENCE_DATE },
          deps,
        ),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      // Switching to Club B via ?orgId= -> Manager view with only Club B's athletes and 1 AuditLog
      const managerPage = await getDashboardPageData(
        { orgId: CLUB_B_ID, referenceDate: REFERENCE_DATE },
        deps,
      );
      expect(managerPage.status).toBe("manager");
      if (managerPage.status !== "manager" || managerPage.selectedAthlete === null) {
        throw new Error("Expected manager view on Club B");
      }
      expect(managerPage.activeClub).toEqual({
        id: CLUB_B_ID,
        name: "364-beta-club",
        role: "manager",
        timezone: "America/Mexico_City",
      });
      expect(managerPage.athletes.map((athlete) => athlete.id)).toEqual([ATHLETE_B_ID]);
      expect(managerPage.selectedAthlete.id).toBe(ATHLETE_B_ID);
      expect(managerPage.evolution.currentWeek).toEqual({
        weekStart: "2026-11-02",
        volumeMeters: 11000,
        completedSessionsCount: 1,
        averageRpe: 7,
      });

      const auditRows = await db.auditLog.findMany({
        where: { subjectId: ATHLETE_B_ID },
      });
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toMatchObject({
        actorId: ATHLETE_A_ID,
        actorRole: "manager",
        subjectId: ATHLETE_B_ID,
        action: "read",
        resource: "session_log",
        resourceId: null,
      });
    });
  });
});
