import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import {
  getClubDashboardMetrics,
  getDashboardPageData,
  type DashboardQueriesDeps,
} from "@/lib/analytics/dashboard-queries";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { ORG_ROLES } from "@/lib/permissions/org-roles";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NotFoundSignal();
  }),
  forbidden: vi.fn(() => {
    throw new ForbiddenSignal();
  }),
}));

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

const ADMIN_USER = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "admin@stridesync.es",
  nick: "Admin",
  roleGlobal: "admin" as const,
};

const ATHLETE_USER = {
  id: "00000000-0000-4000-8000-000000000002",
  email: "ana@stridesync.es",
  nick: "Ana",
  roleGlobal: "user" as const,
};

const MANAGER_USER = {
  id: "00000000-0000-4000-8000-000000000003",
  email: "coach@stridesync.es",
  nick: "Coach",
  roleGlobal: "user" as const,
};

const OTHER_ATHLETE_USER = {
  id: "00000000-0000-4000-8000-000000000004",
  email: "bruno@stridesync.es",
  nick: null,
  roleGlobal: "user" as const,
};

const REFERENCE_DATE = new Date("2026-11-04T12:00:00.000Z");

const CLUB_A = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Club Alpha",
  timezone: "Europe/Madrid",
};

const CLUB_B = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Club Beta",
  timezone: "America/Mexico_City",
};

function makeEmptyEvolution(): WeeklyEvolution {
  const weeks = [
    "2026-09-28",
    "2026-10-05",
    "2026-10-12",
    "2026-10-19",
    "2026-10-26",
    "2026-11-02",
  ].map((weekStart) => ({
    weekStart,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averageRpe: null,
  }));

  return {
    weeks,
    currentWeek: { ...weeks[5] },
    weeklyFrequency: 0,
    volumeTrend: {
      currentWeekMeters: 0,
      previousWeekMeters: 0,
      deltaPercent: null,
      volumeAlertTriggered: false,
    },
  };
}

function makeEvolutionWithRpe(): WeeklyEvolution {
  const evolution = makeEmptyEvolution();
  evolution.weeks[3] = {
    weekStart: "2026-10-19",
    volumeMeters: 12000,
    completedSessionsCount: 2,
    averageRpe: 6.5,
  };
  evolution.weeks[5] = {
    weekStart: "2026-11-02",
    volumeMeters: 15000,
    completedSessionsCount: 3,
    averageRpe: 7,
  };
  evolution.currentWeek = { ...evolution.weeks[5] };
  evolution.weeklyFrequency = 5 / 6;
  evolution.volumeTrend = {
    currentWeekMeters: 15000,
    previousWeekMeters: 0,
    deltaPercent: null,
    volumeAlertTriggered: false,
  };
  return evolution;
}

function createFakeDeps() {
  const membershipFindMany = vi.fn();
  const membershipFindUnique = vi.fn();
  const userFindUnique = vi.fn();

  const tx = {
    membership: {
      findMany: membershipFindMany,
      findUnique: membershipFindUnique,
    },
    user: {
      findUnique: userFindUnique,
    },
  } as unknown as Prisma.TransactionClient;

  const dbTransaction = vi.fn(async (callback: (client: Prisma.TransactionClient) => Promise<unknown>) =>
    callback(tx),
  );

  const db = {
    membership: {
      findMany: membershipFindMany,
      findUnique: membershipFindUnique,
    },
    user: {
      findUnique: userFindUnique,
    },
    $transaction: dbTransaction,
  } as unknown as PrismaClient;

  const requireAuth = vi.fn();
  const requireOrgRole = vi.fn();
  const recordAudit = vi.fn(async () => undefined);
  const getAthleteWeeklyEvolution = vi.fn(async () => makeEmptyEvolution());

  const deps: DashboardQueriesDeps = {
    db,
    requireAuth,
    requireOrgRole,
    recordAudit,
    getAthleteWeeklyEvolution,
  };

  return {
    deps,
    db,
    tx,
    membershipFindMany,
    membershipFindUnique,
    userFindUnique,
    dbTransaction,
    requireAuth,
    requireOrgRole,
    recordAudit,
    getAthleteWeeklyEvolution,
  };
}

describe("dashboard-queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Admin and no-club guards", () => {
    it("returns { status: 'admin' } from getDashboardPageData without touching DB, requireOrgRole, evolution, or AuditLog", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ADMIN_USER);

      const result = await getDashboardPageData(
        { orgId: CLUB_A.id, athleteId: ATHLETE_USER.id },
        f.deps,
      );

      expect(result).toEqual({ status: "admin" });
      expect(f.requireAuth).toHaveBeenCalledTimes(1);
      expect(f.requireOrgRole).not.toHaveBeenCalled();
      expect(f.membershipFindMany).not.toHaveBeenCalled();
      expect(f.membershipFindUnique).not.toHaveBeenCalled();
      expect(f.userFindUnique).not.toHaveBeenCalled();
      expect(f.dbTransaction).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("rejects Admin with 403 forbidden() in getClubDashboardMetrics without querying DB or AuditLog", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ADMIN_USER);

      await expect(
        getClubDashboardMetrics(CLUB_A.id, { athleteId: ATHLETE_USER.id }, f.deps),
      ).rejects.toBeInstanceOf(ForbiddenSignal);

      expect(f.requireAuth).toHaveBeenCalledTimes(1);
      expect(f.requireOrgRole).not.toHaveBeenCalled();
      expect(f.membershipFindMany).not.toHaveBeenCalled();
      expect(f.membershipFindUnique).not.toHaveBeenCalled();
      expect(f.userFindUnique).not.toHaveBeenCalled();
      expect(f.dbTransaction).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("returns { status: 'no-club' } when user has no clubs and no orgId is requested", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.membershipFindMany.mockResolvedValue([]);

      const result = await getDashboardPageData({ orgId: ["   "] }, f.deps);

      expect(result).toEqual({ status: "no-club" });
      expect(f.requireOrgRole).not.toHaveBeenCalled();
      expect(f.membershipFindMany).toHaveBeenCalledWith({
        where: { userId: ATHLETE_USER.id },
        select: {
          orgId: true,
          role: true,
          organization: { select: { name: true, timezone: true } },
        },
        orderBy: [{ organization: { name: "asc" } }, { orgId: "asc" }],
      });
      expect(f.userFindUnique).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("propagates notFound() when a user with no clubs requests a foreign orgId", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockRejectedValue(new NotFoundSignal());

      await expect(getDashboardPageData({ orgId: CLUB_B.id }, f.deps)).rejects.toBeInstanceOf(
        NotFoundSignal,
      );

      expect(f.requireOrgRole).toHaveBeenCalledWith(CLUB_B.id, ORG_ROLES["sessionMetrics.read"]);
      expect(f.membershipFindMany).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("propagates notFound() from getClubDashboardMetrics for a non-member", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockRejectedValue(new NotFoundSignal());

      await expect(getClubDashboardMetrics(CLUB_B.id, undefined, f.deps)).rejects.toBeInstanceOf(
        NotFoundSignal,
      );

      expect(f.requireOrgRole).toHaveBeenCalledWith(CLUB_B.id, ORG_ROLES["sessionMetrics.read"]);
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("calls notFound() if requested orgId is absent from user's memberships", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "athlete" });
      f.membershipFindMany.mockResolvedValue([
        {
          orgId: CLUB_A.id,
          role: "athlete",
          organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
        },
      ]);

      await expect(getDashboardPageData({ orgId: CLUB_B.id }, f.deps)).rejects.toBeInstanceOf(
        NotFoundSignal,
      );
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("calls forbidden() if requireOrgRole resolves with an unexpected role like admin", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "admin" });
      f.membershipFindMany.mockResolvedValue([
        {
          orgId: CLUB_A.id,
          role: "athlete",
          organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
        },
      ]);

      await expect(getDashboardPageData(undefined, f.deps)).rejects.toBeInstanceOf(ForbiddenSignal);
      await expect(getClubDashboardMetrics(CLUB_A.id, undefined, f.deps)).rejects.toBeInstanceOf(
        ForbiddenSignal,
      );
    });
  });

  describe("Athlete view", () => {
    it("loads own evolution with includeRpe: true when healthConsentAt is set and never writes AuditLog", async () => {
      const f = createFakeDeps();
      const evolution = makeEvolutionWithRpe();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.membershipFindMany.mockResolvedValue([
        {
          orgId: CLUB_A.id,
          role: "athlete",
          organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
        },
        {
          orgId: CLUB_B.id,
          role: "manager",
          organization: { name: CLUB_B.name, timezone: CLUB_B.timezone },
        },
      ]);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "athlete" });
      f.userFindUnique.mockResolvedValue({ healthConsentAt: new Date("2026-10-01T10:00:00Z") });
      f.getAthleteWeeklyEvolution.mockResolvedValue(evolution);

      const result = await getDashboardPageData(
        {
          orgId: [`  ${CLUB_A.id.toUpperCase()}  `, CLUB_B.id],
          athleteId: [`  ${ATHLETE_USER.id.toUpperCase()}  `],
          referenceDate: REFERENCE_DATE,
        },
        f.deps,
      );

      expect(f.requireOrgRole).toHaveBeenCalledWith(
        CLUB_A.id.toUpperCase(),
        ORG_ROLES["sessionMetrics.read"],
      );
      expect(f.userFindUnique).toHaveBeenCalledWith({
        where: { id: ATHLETE_USER.id },
        select: { healthConsentAt: true },
      });
      expect(f.getAthleteWeeklyEvolution).toHaveBeenCalledWith({
        athleteId: ATHLETE_USER.id,
        orgId: CLUB_A.id,
        referenceDate: REFERENCE_DATE,
        includeRpe: true,
        db: f.db,
      });
      expect(f.recordAudit).not.toHaveBeenCalled();
      expect(result).toEqual({
        status: "athlete",
        clubs: [
          { id: CLUB_A.id, name: CLUB_A.name, role: "athlete", timezone: CLUB_A.timezone },
          { id: CLUB_B.id, name: CLUB_B.name, role: "manager", timezone: CLUB_B.timezone },
        ],
        activeClub: { id: CLUB_A.id, name: CLUB_A.name, role: "athlete", timezone: CLUB_A.timezone },
        role: "athlete",
        orgId: CLUB_A.id,
        athleteId: ATHLETE_USER.id,
        hasHealthConsent: true,
        evolution,
      });
    });

    it("loads own evolution with includeRpe: false when healthConsentAt is null and never writes AuditLog", async () => {
      const f = createFakeDeps();
      const evolution = makeEmptyEvolution();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "athlete" });
      f.userFindUnique.mockResolvedValue({ healthConsentAt: null });
      f.getAthleteWeeklyEvolution.mockResolvedValue(evolution);

      const result = await getClubDashboardMetrics(
        CLUB_A.id.toUpperCase(),
        { athleteId: ["   ", OTHER_ATHLETE_USER.id], referenceDate: REFERENCE_DATE },
        f.deps,
      );

      expect(f.getAthleteWeeklyEvolution).toHaveBeenCalledWith({
        athleteId: ATHLETE_USER.id,
        orgId: CLUB_A.id,
        referenceDate: REFERENCE_DATE,
        includeRpe: false,
        db: f.db,
      });
      expect(f.recordAudit).not.toHaveBeenCalled();
      expect(result).toEqual({
        role: "athlete",
        orgId: CLUB_A.id,
        athleteId: ATHLETE_USER.id,
        hasHealthConsent: false,
        evolution,
      });
    });

    it("rejects foreign or malformed athleteId with notFound() (404) without querying user or evolution", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.membershipFindMany.mockResolvedValue([
        {
          orgId: CLUB_A.id,
          role: "athlete",
          organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
        },
      ]);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "athlete" });

      await expect(
        getDashboardPageData({ athleteId: OTHER_ATHLETE_USER.id }, f.deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);
      await expect(
        getClubDashboardMetrics(CLUB_A.id, { athleteId: "not-a-uuid" }, f.deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      expect(f.userFindUnique).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("calls notFound() when the athlete user record is missing in DB", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(ATHLETE_USER);
      f.requireOrgRole.mockResolvedValue({ user: ATHLETE_USER, role: "athlete" });
      f.userFindUnique.mockResolvedValue(null);

      await expect(getClubDashboardMetrics(CLUB_A.id, undefined, f.deps)).rejects.toBeInstanceOf(
        NotFoundSignal,
      );
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });
  });

  describe("Manager view and AuditLog", () => {
    it("lists active club Athletes in member order, defaults to first Athlete, and records AuditLog when RPE is returned", async () => {
      const f = createFakeDeps();
      const evolution = makeEvolutionWithRpe();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.membershipFindMany
        .mockResolvedValueOnce([
          {
            orgId: CLUB_A.id,
            role: "manager",
            organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
          },
        ])
        .mockResolvedValueOnce([
          {
            user: {
              id: ATHLETE_USER.id,
              nick: ATHLETE_USER.nick,
              email: ATHLETE_USER.email,
              healthConsentAt: new Date("2026-10-01T10:00:00Z"),
            },
          },
          {
            user: {
              id: OTHER_ATHLETE_USER.id,
              nick: OTHER_ATHLETE_USER.nick,
              email: OTHER_ATHLETE_USER.email,
              healthConsentAt: null,
            },
          },
        ]);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.getAthleteWeeklyEvolution.mockResolvedValue(evolution);

      const result = await getDashboardPageData(
        { orgId: [`  ${CLUB_A.id.toUpperCase()}  `, CLUB_B.id], athleteId: ["   "], referenceDate: REFERENCE_DATE },
        f.deps,
      );

      expect(f.requireOrgRole).toHaveBeenCalledWith(
        CLUB_A.id.toUpperCase(),
        ORG_ROLES["sessionMetrics.read"],
      );
      expect(f.membershipFindUnique).toHaveBeenCalledTimes(1);
      expect(f.membershipFindUnique).toHaveBeenCalledWith({
        where: { userId_orgId: { userId: MANAGER_USER.id, orgId: CLUB_A.id } },
        select: { role: true },
      });
      expect(f.membershipFindMany).toHaveBeenNthCalledWith(2, {
        where: { orgId: CLUB_A.id, role: "athlete" },
        orderBy: [
          { joinedAt: "asc" },
          { user: { nick: "asc" } },
          { user: { email: "asc" } },
          { userId: "asc" },
        ],
        select: {
          user: {
            select: {
              id: true,
              nick: true,
              email: true,
              healthConsentAt: true,
            },
          },
        },
      });
      expect(f.getAthleteWeeklyEvolution).toHaveBeenCalledWith({
        athleteId: ATHLETE_USER.id,
        orgId: CLUB_A.id,
        referenceDate: REFERENCE_DATE,
        includeRpe: true,
        db: f.tx,
      });
      expect(f.recordAudit).toHaveBeenCalledTimes(1);
      expect(f.recordAudit).toHaveBeenCalledWith(f.tx, {
        actorId: MANAGER_USER.id,
        actorRole: "manager",
        subjectId: ATHLETE_USER.id,
        action: "read",
        resource: "session_log",
        resourceId: null,
      });

      const expectedAthletes = [
        {
          id: ATHLETE_USER.id,
          nick: "Ana",
          email: "ana@stridesync.es",
          label: "Ana (ana@stridesync.es)",
          hasHealthConsent: true,
        },
        {
          id: OTHER_ATHLETE_USER.id,
          nick: null,
          email: "bruno@stridesync.es",
          label: "bruno@stridesync.es",
          hasHealthConsent: false,
        },
      ];

      expect(result).toEqual({
        status: "manager",
        clubs: [{ id: CLUB_A.id, name: CLUB_A.name, role: "manager", timezone: CLUB_A.timezone }],
        activeClub: { id: CLUB_A.id, name: CLUB_A.name, role: "manager", timezone: CLUB_A.timezone },
        role: "manager",
        orgId: CLUB_A.id,
        athletes: expectedAthletes,
        selectedAthlete: expectedAthletes[0],
        hasHealthConsent: true,
        evolution,
      });
    });

    it("returns empty athletes and null evolution without calling getAthleteWeeklyEvolution or AuditLog when club has 0 athletes", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.membershipFindMany.mockResolvedValueOnce([]);

      const result = await getClubDashboardMetrics(CLUB_A.id, undefined, f.deps);

      expect(result).toEqual({
        role: "manager",
        orgId: CLUB_A.id,
        athletes: [],
        selectedAthlete: null,
        hasHealthConsent: false,
        evolution: null,
      });
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("selects requested Athlete without health consent, sets includeRpe: false, and writes NO AuditLog", async () => {
      const f = createFakeDeps();
      const evolution = makeEmptyEvolution();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.membershipFindMany.mockResolvedValueOnce([
        {
          user: {
            id: ATHLETE_USER.id,
            nick: ATHLETE_USER.nick,
            email: ATHLETE_USER.email,
            healthConsentAt: new Date("2026-10-01T10:00:00Z"),
          },
        },
        {
          user: {
            id: OTHER_ATHLETE_USER.id,
            nick: OTHER_ATHLETE_USER.nick,
            email: OTHER_ATHLETE_USER.email,
            healthConsentAt: null,
          },
        },
      ]);
      f.getAthleteWeeklyEvolution.mockResolvedValue(evolution);

      const result = await getClubDashboardMetrics(
        CLUB_A.id,
        { athleteId: `  ${OTHER_ATHLETE_USER.id.toUpperCase()}  `, referenceDate: REFERENCE_DATE },
        f.deps,
      );

      expect(f.membershipFindUnique).toHaveBeenCalledTimes(1);
      expect(f.getAthleteWeeklyEvolution).toHaveBeenCalledWith({
        athleteId: OTHER_ATHLETE_USER.id,
        orgId: CLUB_A.id,
        referenceDate: REFERENCE_DATE,
        includeRpe: false,
        db: f.tx,
      });
      expect(f.recordAudit).not.toHaveBeenCalled();
      expect(result.role).toBe("manager");
      if (result.role === "manager") {
        expect(result.selectedAthlete?.id).toBe(OTHER_ATHLETE_USER.id);
        expect(result.hasHealthConsent).toBe(false);
        expect(result.evolution).toEqual(evolution);
      }
    });

    it("does NOT write AuditLog when Athlete has consent but all 6 weeks have averageRpe === null", async () => {
      const f = createFakeDeps();
      const evolution = makeEmptyEvolution();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.membershipFindMany.mockResolvedValueOnce([
        {
          user: {
            id: ATHLETE_USER.id,
            nick: ATHLETE_USER.nick,
            email: ATHLETE_USER.email,
            healthConsentAt: new Date("2026-10-01T10:00:00Z"),
          },
        },
      ]);
      f.getAthleteWeeklyEvolution.mockResolvedValue(evolution);

      const result = await getClubDashboardMetrics(
        CLUB_A.id,
        { athleteId: ATHLETE_USER.id, referenceDate: REFERENCE_DATE },
        f.deps,
      );

      expect(f.membershipFindUnique).toHaveBeenCalledTimes(1);

      expect(f.getAthleteWeeklyEvolution).toHaveBeenCalledWith({
        athleteId: ATHLETE_USER.id,
        orgId: CLUB_A.id,
        referenceDate: REFERENCE_DATE,
        includeRpe: true,
        db: f.tx,
      });
      expect(f.recordAudit).not.toHaveBeenCalled();
      expect(result.hasHealthConsent).toBe(true);
    });

    it("rejects malformed athleteId before starting a transaction", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });

      await expect(
        getClubDashboardMetrics(CLUB_A.id, { athleteId: "not-a-uuid" }, f.deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      expect(f.dbTransaction).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("rejects foreign, ex-member, or Manager target athleteId with notFound() (404)", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });

      // Foreign or ex-member: not present in active club athlete list
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.membershipFindMany.mockResolvedValueOnce([
        {
          user: {
            id: ATHLETE_USER.id,
            nick: ATHLETE_USER.nick,
            email: ATHLETE_USER.email,
            healthConsentAt: new Date("2026-10-01T10:00:00Z"),
          },
        },
      ]);

      await expect(
        getClubDashboardMetrics(CLUB_A.id, { athleteId: OTHER_ATHLETE_USER.id }, f.deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      // Manager target: excluded by `role: "athlete"` filter so not present in athletes list
      f.membershipFindUnique.mockResolvedValueOnce({ role: "manager" });
      f.membershipFindMany.mockResolvedValueOnce([
        {
          user: {
            id: ATHLETE_USER.id,
            nick: ATHLETE_USER.nick,
            email: ATHLETE_USER.email,
            healthConsentAt: new Date("2026-10-01T10:00:00Z"),
          },
        },
      ]);

      await expect(
        getClubDashboardMetrics(CLUB_A.id, { athleteId: MANAGER_USER.id }, f.deps),
      ).rejects.toBeInstanceOf(NotFoundSignal);

      expect(f.membershipFindUnique).toHaveBeenCalledTimes(2);
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("re-verifies Manager role in tx: throws notFound() if expelled and forbidden() if demoted", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });

      // Expelled between requireOrgRole and transaction
      f.membershipFindUnique.mockResolvedValueOnce(null);
      await expect(getClubDashboardMetrics(CLUB_A.id, undefined, f.deps)).rejects.toBeInstanceOf(
        NotFoundSignal,
      );

      // Demoted to athlete between requireOrgRole and transaction
      f.membershipFindUnique.mockResolvedValueOnce({ role: "athlete" });
      await expect(getClubDashboardMetrics(CLUB_A.id, undefined, f.deps)).rejects.toBeInstanceOf(
        ForbiddenSignal,
      );

      expect(f.membershipFindMany).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
    });

    it("skips loading athlete metrics and writing AuditLog when loadManagerMetrics is false", async () => {
      const f = createFakeDeps();
      f.requireAuth.mockResolvedValue(MANAGER_USER);
      f.membershipFindMany.mockResolvedValueOnce([
        {
          orgId: CLUB_A.id,
          role: "manager",
          organization: { name: CLUB_A.name, timezone: CLUB_A.timezone },
        },
      ]);
      f.requireOrgRole.mockResolvedValue({ user: MANAGER_USER, role: "manager" });

      const result = await getDashboardPageData(
        { orgId: CLUB_A.id, athleteId: ATHLETE_USER.id, loadManagerMetrics: false },
        f.deps,
      );

      expect(f.requireOrgRole).toHaveBeenCalledWith(CLUB_A.id, ORG_ROLES["sessionMetrics.read"]);
      expect(f.dbTransaction).not.toHaveBeenCalled();
      expect(f.getAthleteWeeklyEvolution).not.toHaveBeenCalled();
      expect(f.recordAudit).not.toHaveBeenCalled();
      expect(result).toEqual({
        status: "manager",
        clubs: [{ id: CLUB_A.id, name: CLUB_A.name, role: "manager", timezone: CLUB_A.timezone }],
        activeClub: { id: CLUB_A.id, name: CLUB_A.name, role: "manager", timezone: CLUB_A.timezone },
        role: "manager",
        orgId: CLUB_A.id,
        athletes: [],
        selectedAthlete: null,
        hasHealthConsent: false,
        evolution: null,
      });
    });
  });
});
