// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import type { Session } from "next-auth";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type GlobalRole,
  type MembershipRole,
  PrismaClient,
  SessionType,
} from "@/generated/prisma/client";
import {
  type AnalyticsExportDeps,
  handleAnalyticsExportRequest,
} from "@/lib/analytics/export";
import { getAthleteWeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { listAccessesToUser, recordAudit } from "@/lib/gdpr/audit";
import { getCurrentUser } from "@/lib/permissions/current-user";
import { PrismaCurrentUserRepository } from "@/lib/permissions/current-user-repository";
import { PrismaMembershipRepository } from "@/lib/permissions/membership-repository";
import { getOrgRole, type OrgRole } from "@/lib/permissions/org-role";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";

const mockAuth = vi.hoisted(() => vi.fn<() => Promise<Session | null>>());

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: mockAuth }));

const url = process.env.DATABASE_URL_TEST;

const ADMIN_ID = "44000000-0000-4000-8000-000000000001";
const MANAGER_ID = "44000000-0000-4000-8000-000000000002";
const OTHER_MANAGER_ID = "44000000-0000-4000-8000-000000000003";
const ATHLETE_CONSENT_ID = "44000000-0000-4000-8000-000000000004";
const ATHLETE_NO_CONSENT_ID = "44000000-0000-4000-8000-000000000005";
const ATHLETE_EMPTY_ID = "44000000-0000-4000-8000-000000000006";
const OUTSIDER_ID = "44000000-0000-4000-8000-000000000007";
const BLOCKED_ID = "44000000-0000-4000-8000-000000000008";

const ALL_USER_IDS = [
  ADMIN_ID,
  MANAGER_ID,
  OTHER_MANAGER_ID,
  ATHLETE_CONSENT_ID,
  ATHLETE_NO_CONSENT_ID,
  ATHLETE_EMPTY_ID,
  OUTSIDER_ID,
  BLOCKED_ID,
];

const CLUB_A_ID = "44010000-0000-4000-8000-000000000001";
const CLUB_B_ID = "44010000-0000-4000-8000-000000000002";
const EMPTY_CLUB_ID = "44010000-0000-4000-8000-000000000003";
const ALL_ORG_IDS = [CLUB_A_ID, CLUB_B_ID, EMPTY_CLUB_ID];

// Wednesday 2026-11-04 in Europe/Madrid (CET, UTC+1).
const REFERENCE_DATE = new Date("2026-11-04T12:00:00.000Z");

describe("Integration: GET /api/analytics/export (#440)", { timeout: 30_000 }, () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const currentUserRepo = new PrismaCurrentUserRepository(db);
  const membershipRepo = new PrismaMembershipRepository(db);

  const getCurrentUserFn = () => getCurrentUser(mockAuth, currentUserRepo);
  const getOrgRoleFn = (orgId: string, roles: readonly OrgRole[]) =>
    getOrgRole(orgId, roles, getCurrentUserFn, membershipRepo);

  const deps: AnalyticsExportDeps = {
    db,
    requireApiAuth: () => requireApiAuth(getCurrentUserFn),
    requireApiOrgRole: (orgId, roles) => requireApiOrgRole(orgId, roles, getOrgRoleFn),
    getAthleteWeeklyEvolution,
    recordAudit,
    now: () => REFERENCE_DATE,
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

  function makeRequest(query = ""): Request {
    const suffix = query ? `?${query}` : "";
    return new Request(`https://localhost:8443/api/analytics/export${suffix}`, {
      method: "GET",
    });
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
    durationS?: number | null;
    rpe?: number | null;
    sessionType?: SessionType;
  }) {
    const session = await db.trainingSession.create({
      data: {
        orgId: input.orgId,
        origin: "free",
        sessionType: input.sessionType ?? SessionType.rodaje,
        scheduledAt: new Date(input.performedAt),
        athleteId: input.athleteId,
      },
    });
    await db.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId: input.athleteId,
        completed: input.completed ?? true,
        distanceM: input.distanceM === undefined ? 10000 : input.distanceM,
        durationS: input.durationS === undefined ? 3000 : input.durationS,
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

  it("returns 401 for anonymous and blocked callers", async () => {
    await createUser({
      id: BLOCKED_ID,
      email: "440-blocked@example.test",
      blockedAt: new Date("2026-10-01T10:00:00.000Z"),
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Club Secret",
      members: [{ userId: BLOCKED_ID, role: "athlete" }],
    });

    signInAs(null);
    const anonRes = await handleAnalyticsExportRequest(makeRequest(`orgId=${CLUB_A_ID}`), deps);
    expect(anonRes.status).toBe(401);

    signInAs(BLOCKED_ID);
    const blockedRes = await handleAnalyticsExportRequest(makeRequest(`orgId=${CLUB_A_ID}`), deps);
    expect(blockedRes.status).toBe(401);
    expect(await countTestAuditRows()).toBe(0);
  });

  it("returns 403 for global Admin without reading metrics or writing AuditLog", async () => {
    await createUser({
      id: ADMIN_ID,
      email: "440-admin@example.test",
      roleGlobal: "admin",
    });
    await createClub({ id: CLUB_A_ID, name: "Club A" });

    signInAs(ADMIN_ID);
    const res = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&format=json`),
      deps,
    );
    expect(res.status).toBe(403);
    expect(await countTestAuditRows()).toBe(0);
  });

  it("returns 400 JSON for missing orgId or invalid format/filter params", async () => {
    await createUser({ id: ATHLETE_CONSENT_ID, email: "440-a@example.test" });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [{ userId: ATHLETE_CONSENT_ID, role: "athlete" }],
    });
    signInAs(ATHLETE_CONSENT_ID);

    for (const query of [
      "",
      `orgId=${CLUB_A_ID}&format=pdf`,
      `orgId=${CLUB_A_ID}&weeks=8`,
      `orgId=${CLUB_A_ID}&from=2026-10-10&to=2026-10-01`,
      `orgId=${CLUB_A_ID}&sessionType=invalid`,
      `orgId=${CLUB_A_ID}&format=csv&format=json`,
    ]) {
      const res = await handleAnalyticsExportRequest(makeRequest(query), deps);
      expect(res.status).toBe(400);
      expect(res.headers.get("Content-Type")).toContain("application/json");
    }
  });

  it("returns 404 anti-enumeration for malformed/foreign clubs, outsider, and foreign athleteId", async () => {
    await createUser({ id: ATHLETE_CONSENT_ID, email: "440-a@example.test", healthConsent: true });
    await createUser({ id: ATHLETE_NO_CONSENT_ID, email: "440-b@example.test" });
    await createUser({ id: MANAGER_ID, email: "440-m@example.test" });
    await createUser({ id: OTHER_MANAGER_ID, email: "440-m2@example.test" });
    await createUser({ id: OUTSIDER_ID, email: "440-out@example.test" });

    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete" },
        { userId: ATHLETE_NO_CONSENT_ID, role: "athlete" },
      ],
    });
    await createClub({
      id: CLUB_B_ID,
      name: "Club B",
      members: [{ userId: OTHER_MANAGER_ID, role: "manager" }],
    });
    await createClub({
      id: EMPTY_CLUB_ID,
      name: "Empty Club",
      members: [{ userId: MANAGER_ID, role: "manager" }],
    });

    signInAs(OUTSIDER_ID);
    expect(
      (await handleAnalyticsExportRequest(makeRequest(`orgId=${CLUB_A_ID}`), deps)).status,
    ).toBe(404);
    expect(
      (await handleAnalyticsExportRequest(makeRequest("orgId=not-a-uuid"), deps)).status,
    ).toBe(404);

    signInAs(ATHLETE_CONSENT_ID);
    expect(
      (
        await handleAnalyticsExportRequest(
          makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_NO_CONSENT_ID}`),
          deps,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await handleAnalyticsExportRequest(
          makeRequest(`orgId=${CLUB_A_ID}&athleteId=bad-id`),
          deps,
        )
      ).status,
    ).toBe(404);

    signInAs(MANAGER_ID);
    expect(
      (await handleAnalyticsExportRequest(makeRequest(`orgId=${CLUB_B_ID}`), deps)).status,
    ).toBe(404);
    expect(
      (
        await handleAnalyticsExportRequest(
          makeRequest(`orgId=${CLUB_A_ID}&athleteId=${OUTSIDER_ID}`),
          deps,
        )
      ).status,
    ).toBe(404);
    expect(
      (await handleAnalyticsExportRequest(makeRequest(`orgId=${EMPTY_CLUB_ID}`), deps)).status,
    ).toBe(404);
  });

  it("exports Athlete CSV & JSON with consent, headers without PII, and no AuditLog", async () => {
    await createUser({
      id: ATHLETE_CONSENT_ID,
      email: "440-elena@example.test",
      nick: "ElenaSecretNick",
      healthConsent: true,
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Secret Club Name",
      timezone: "Europe/Madrid",
      members: [{ userId: ATHLETE_CONSENT_ID, role: "athlete" }],
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_CONSENT_ID,
      performedAt: "2026-11-02T10:00:00.000Z",
      distanceM: 12000,
      durationS: 3600,
      rpe: 7,
      sessionType: SessionType.rodaje,
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_CONSENT_ID,
      performedAt: "2026-11-03T10:00:00.000Z",
      distanceM: 8000,
      durationS: 2000,
      rpe: 8,
      sessionType: SessionType.intervalos,
    });

    signInAs(ATHLETE_CONSENT_ID);

    const csvRes = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&format=csv&weeks=4`),
      deps,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(csvRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="stridesync-analytics-2026-11-04.csv"',
    );
    expect(csvRes.headers.get("Cache-Control")).toBe("no-store");
    expect(csvRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(csvRes.headers.get("Content-Disposition")).not.toContain("Elena");
    expect(csvRes.headers.get("Content-Disposition")).not.toContain("Secret");

    const csvText = await csvRes.text();
    const lines = csvText.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "weekStart,weekEnd,volumeMeters,volumeKm,completedSessions,averagePaceSecondsPerKm,averageRpe",
    );
    expect(lines).toHaveLength(5);
    expect(lines[4]).toBe("2026-11-02,2026-11-08,20000,20,2,280,7.5");

    const jsonRes = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&format=json&weeks=4&sessionType=intervalos`),
      deps,
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(jsonRes.headers.get("Cache-Control")).toBe("no-store");
    expect(jsonRes.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const payload = JSON.parse(await jsonRes.text()) as {
      hasHealthConsent: boolean;
      organization: { id: string; timezone: string };
      summary: { totalVolumeMeters: number; totalCompletedSessions: number; averageRpe?: number };
      weeks: Array<{ weekStart: string; weekEnd: string; averageRpe?: number | null }>;
      bySessionType: Array<{ sessionType: string }>;
    };
    expect(payload.hasHealthConsent).toBe(true);
    expect(payload.organization).toStrictEqual({ id: CLUB_A_ID, timezone: "Europe/Madrid" });
    expect(payload.summary.totalVolumeMeters).toBe(8000);
    expect(payload.summary.totalCompletedSessions).toBe(1);
    expect(payload.summary.averageRpe).toBe(8);
    expect(payload.bySessionType).toHaveLength(1);
    expect(payload.bySessionType[0].sessionType).toBe("intervalos");
    expect(payload.weeks).toHaveLength(4);
    expect(await countTestAuditRows()).toBe(0);
  });

  it("omits averageRpe from CSV/JSON and skips AuditLog when Athlete lacks health consent", async () => {
    await createUser({ id: MANAGER_ID, email: "440-mgr@example.test" });
    await createUser({
      id: ATHLETE_NO_CONSENT_ID,
      email: "440-noconsent@example.test",
      healthConsent: false,
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_NO_CONSENT_ID, role: "athlete" },
      ],
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_NO_CONSENT_ID,
      performedAt: "2026-11-02T10:00:00.000Z",
      distanceM: 10000,
      durationS: 3000,
      rpe: 9,
    });

    const evolutionSpy = vi.fn(getAthleteWeeklyEvolution);
    const spiedDeps: AnalyticsExportDeps = { ...deps, getAthleteWeeklyEvolution: evolutionSpy };

    signInAs(MANAGER_ID);

    const csvRes = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_NO_CONSENT_ID}&format=csv`),
      spiedDeps,
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).not.toContain("averageRpe");
    expect(evolutionSpy).toHaveBeenCalledWith(expect.objectContaining({ includeRpe: false }));

    const jsonRes = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_NO_CONSENT_ID}&format=json`),
      spiedDeps,
    );
    expect(jsonRes.status).toBe(200);
    const json = JSON.parse(await jsonRes.text()) as {
      hasHealthConsent: boolean;
      summary: Record<string, unknown>;
      weeks: Array<Record<string, unknown>>;
    };
    expect(json.hasHealthConsent).toBe(false);
    expect("averageRpe" in json.summary).toBe(false);
    for (const week of json.weeks) {
      expect("averageRpe" in week).toBe(false);
    }
    expect(await countTestAuditRows()).toBe(0);
  });

  it("writes AuditLog only when Manager exports RPE logs with consent inside custom range", async () => {
    await createUser({ id: MANAGER_ID, email: "440-mgr@example.test" });
    await createUser({
      id: ATHLETE_CONSENT_ID,
      email: "440-consent@example.test",
      healthConsent: true,
    });
    await createUser({
      id: ATHLETE_EMPTY_ID,
      email: "440-empty@example.test",
      healthConsent: true,
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      timezone: "Europe/Madrid",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete", joinedAt: new Date("2026-09-01T00:00:00Z") },
        { userId: ATHLETE_EMPTY_ID, role: "athlete", joinedAt: new Date("2026-09-02T00:00:00Z") },
      ],
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_CONSENT_ID,
      performedAt: "2026-10-20T08:00:00.000Z",
      distanceM: 15000,
      durationS: 4500,
      rpe: 6,
    });

    signInAs(MANAGER_ID);

    // Custom range without RPE logs -> no AuditLog
    const emptyRangeRes = await handleAnalyticsExportRequest(
      makeRequest(
        `orgId=${CLUB_A_ID}&athleteId=${ATHLETE_EMPTY_ID}&format=json&from=2026-10-19&to=2026-10-25`,
      ),
      deps,
    );
    expect(emptyRangeRes.status).toBe(200);
    expect(await countTestAuditRows()).toBe(0);

    // Custom range with RPE log -> AuditLog recorded atomically
    const rpeRes = await handleAnalyticsExportRequest(
      makeRequest(
        `orgId=${CLUB_A_ID}&athleteId=${ATHLETE_CONSENT_ID}&format=json&from=2026-10-19&to=2026-10-25`,
      ),
      deps,
    );
    expect(rpeRes.status).toBe(200);
    const auditRows = await db.auditLog.findMany({
      where: { subjectId: ATHLETE_CONSENT_ID },
    });
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actorId: MANAGER_ID,
      actorRole: "manager",
      subjectId: ATHLETE_CONSENT_ID,
      action: "read",
      resource: "session_log",
      resourceId: null,
    });

    const accesses = await listAccessesToUser(db, ATHLETE_CONSENT_ID);
    expect(accesses).toHaveLength(1);
    expect(accesses[0]).toMatchObject({
      action: "read",
      resource: "session_log",
      actor_role: "manager",
    });
  });

  it("aborts export without returning RPE if AuditLog write fails inside the Manager transaction", async () => {
    await createUser({ id: MANAGER_ID, email: "440-mgr@example.test" });
    await createUser({
      id: ATHLETE_CONSENT_ID,
      email: "440-consent@example.test",
      healthConsent: true,
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      timezone: "Europe/Madrid",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete" },
      ],
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_CONSENT_ID,
      performedAt: "2026-11-02T10:00:00.000Z",
      distanceM: 10000,
      durationS: 3000,
      rpe: 8,
    });

    const failingRecordAudit = vi.fn().mockRejectedValue(new Error("audit write failed"));
    const failingDeps: AnalyticsExportDeps = {
      ...deps,
      recordAudit: failingRecordAudit,
    };

    signInAs(MANAGER_ID);

    await expect(
      handleAnalyticsExportRequest(
        makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_CONSENT_ID}&format=json`),
        failingDeps,
      ),
    ).rejects.toThrow("audit write failed");

    expect(failingRecordAudit).toHaveBeenCalledTimes(1);
    // Must execute on the Prisma transaction client `tx`, not the top-level `db`.
    expect(failingRecordAudit.mock.calls[0][0]).not.toBe(db);
    expect(await countTestAuditRows()).toBe(0);
  });

  it("selects the first club athlete by default when Manager omits athleteId", async () => {
    await createUser({ id: MANAGER_ID, email: "440-mgr@example.test" });
    await createUser({
      id: ATHLETE_CONSENT_ID,
      email: "440-first@example.test",
      healthConsent: true,
    });
    await createUser({
      id: ATHLETE_NO_CONSENT_ID,
      email: "440-second@example.test",
      healthConsent: false,
    });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete", joinedAt: new Date("2026-09-01T00:00:00Z") },
        { userId: ATHLETE_NO_CONSENT_ID, role: "athlete", joinedAt: new Date("2026-09-10T00:00:00Z") },
      ],
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_CONSENT_ID,
      performedAt: "2026-11-02T10:00:00.000Z",
      distanceM: 9000,
      durationS: 2700,
      rpe: 6,
    });
    await logSession({
      orgId: CLUB_A_ID,
      athleteId: ATHLETE_NO_CONSENT_ID,
      performedAt: "2026-11-02T10:00:00.000Z",
      distanceM: 25000,
      durationS: 7500,
      rpe: 9,
    });

    signInAs(MANAGER_ID);
    const res = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&format=json&weeks=4`),
      deps,
    );
    expect(res.status).toBe(200);
    const payload = JSON.parse(await res.text()) as {
      hasHealthConsent: boolean;
      summary: { totalVolumeMeters: number; averageRpe: number };
    };
    expect(payload.hasHealthConsent).toBe(true);
    expect(payload.summary.totalVolumeMeters).toBe(9000);
    expect(payload.summary.averageRpe).toBe(6);

    const auditRows = await db.auditLog.findMany({ where: { actorId: MANAGER_ID } });
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].subjectId).toBe(ATHLETE_CONSENT_ID);
  });

  it("returns 404 if Manager is removed from club before transaction executes", async () => {
    await createUser({ id: MANAGER_ID, email: "440-removed@example.test" });
    await createUser({ id: ATHLETE_CONSENT_ID, email: "440-a@example.test", healthConsent: true });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete" },
      ],
    });

    const staleRoleDeps: AnalyticsExportDeps = {
      ...deps,
      requireApiOrgRole: async () => ({
        user: {
          id: MANAGER_ID,
          email: "440-removed@example.test",
          nick: null,
          roleGlobal: "user",
          avatarUrl: null,
          avatarPath: null,
          deletedAt: null,
          blockedAt: null,
          healthConsentAt: null,
          healthConsentVersion: null,
        } as Awaited<ReturnType<typeof getCurrentUserFn>> extends { ok: true; user: infer U }
          ? U
          : never,
        role: "manager",
      }),
    };

    await db.membership.delete({
      where: { userId_orgId: { userId: MANAGER_ID, orgId: CLUB_A_ID } },
    });

    signInAs(MANAGER_ID);
    const res = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_CONSENT_ID}`),
      staleRoleDeps,
    );
    expect(res.status).toBe(404);
    expect(await countTestAuditRows()).toBe(0);
  });

  it("returns 403 if Manager lost manager role before transaction executes", async () => {
    await createUser({ id: MANAGER_ID, email: "440-demoted@example.test" });
    await createUser({ id: ATHLETE_CONSENT_ID, email: "440-a@example.test", healthConsent: true });
    await createClub({
      id: CLUB_A_ID,
      name: "Club A",
      members: [
        { userId: MANAGER_ID, role: "manager" },
        { userId: ATHLETE_CONSENT_ID, role: "athlete" },
      ],
    });

    const staleRoleDeps: AnalyticsExportDeps = {
      ...deps,
      requireApiOrgRole: async () => ({
        user: {
          id: MANAGER_ID,
          email: "440-demoted@example.test",
          nick: null,
          roleGlobal: "user",
          avatarUrl: null,
          avatarPath: null,
          deletedAt: null,
          blockedAt: null,
          healthConsentAt: null,
          healthConsentVersion: null,
        } as Awaited<ReturnType<typeof getCurrentUserFn>> extends { ok: true; user: infer U }
          ? U
          : never,
        role: "manager",
      }),
    };

    await db.membership.update({
      where: { userId_orgId: { userId: MANAGER_ID, orgId: CLUB_A_ID } },
      data: { role: "athlete" },
    });

    signInAs(MANAGER_ID);
    const res = await handleAnalyticsExportRequest(
      makeRequest(`orgId=${CLUB_A_ID}&athleteId=${ATHLETE_CONSENT_ID}`),
      staleRoleDeps,
    );
    expect(res.status).toBe(403);
    expect(await countTestAuditRows()).toBe(0);
  });
});
