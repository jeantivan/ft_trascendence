import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTrainingPageData } from "@/lib/training/queries";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { prisma } from "@/lib/prisma";

const listTemplates = vi.hoisted(() => vi.fn());
const listClubSessions = vi.hoisted(() => vi.fn());
const getAthleteSchedule = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/lib/permissions/require-auth", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NotFoundSignal();
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    membership: { findMany: vi.fn() },
    group: { findMany: vi.fn() },
    sessionLog: { findMany: vi.fn() },
    event: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/training/training-service", () => ({
  TrainingService: class {
    listTemplates = listTemplates;
    listClubSessions = listClubSessions;
    getAthleteSchedule = getAthleteSchedule;
  },
}));

class NotFoundSignal extends Error {}

const USER = {
  id: "user-1",
  email: "runner@stridesync.es",
  nick: "Runner",
  roleGlobal: "user" as const,
};

const CLUB_A = { id: "11111111-1111-4111-8111-111111111111", name: "Club Alpha" };
const CLUB_B = { id: "22222222-2222-4222-8222-222222222222", name: "Club Beta" };

const TEMPLATE = {
  id: "tpl-1",
  orgId: CLUB_A.id,
  name: "Base 10K",
  createdBy: USER.id,
  sessions: [],
};

const GROUP = {
  id: "grp-1",
  name: "Avanzado 10K",
  level: "Avanzado",
  objective: "10K",
};

describe("getTrainingPageData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns no-club when the user belongs to no organization and no orgId is provided", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(prisma.membership.findMany).mockResolvedValue([]);

    const result = await getTrainingPageData();

    expect(result).toEqual({ status: "no-club" });
    expect(requireAuth).toHaveBeenCalledTimes(1);
    expect(prisma.membership.findMany).toHaveBeenCalledWith({
      where: { userId: USER.id },
      select: {
        orgId: true,
        organization: { select: { name: true, timezone: true } },
      },
      orderBy: { organization: { name: "asc" } },
    });
  });

  it("loads templates, groups, athletes and enriched club sessions for a manager without selecting rpe", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(prisma.membership.findMany)
      .mockResolvedValueOnce([
        { orgId: CLUB_A.id, organization: { name: CLUB_A.name, timezone: "Europe/Madrid" } },
        { orgId: CLUB_B.id, organization: { name: CLUB_B.name, timezone: "Europe/Madrid" } },
      ] as never)
      .mockResolvedValueOnce([
        {
          userId: "ath-1",
          user: {
            nick: "Ana",
            email: "ana@stridesync.es",
            groupMemberships: [{ groupId: GROUP.id }],
          },
        },
        {
          userId: "ath-2",
          user: {
            nick: null,
            email: "bruno@stridesync.es",
            groupMemberships: [{ groupId: GROUP.id }],
          },
        },
      ] as never);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    listTemplates.mockResolvedValue([TEMPLATE]);
    vi.mocked(prisma.group.findMany).mockResolvedValue([GROUP] as never);
    listClubSessions.mockResolvedValue([
      {
        id: "sess-group",
        orgId: CLUB_A.id,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetDurationS: 3000,
        targetPaceSPerKm: 300,
        // 2026-11-24 00:00 Europe/Madrid = 2026-11-23T23:00:00Z
        scheduledAt: new Date("2026-11-23T23:00:00.000Z"),
        groupId: GROUP.id,
        athleteId: null,
        sourceTemplateId: TEMPLATE.id,
        customizesSessionId: null,
      },
      {
        id: "sess-custom",
        orgId: CLUB_A.id,
        origin: "customized",
        sessionType: "intervalos",
        targetDistanceM: 8000,
        targetDurationS: null,
        targetPaceSPerKm: null,
        scheduledAt: new Date("2026-11-23T23:00:00.000Z"),
        groupId: null,
        athleteId: "ath-1",
        sourceTemplateId: null,
        customizesSessionId: "sess-group",
      },
    ]);
    vi.mocked(prisma.sessionLog.findMany).mockResolvedValue([
      { sessionId: "sess-group", athleteId: "ath-1" },
    ] as never);
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { sessionId: "sess-group" },
    ] as never);

    const result = await getTrainingPageData();

    expect(requireOrgRole).toHaveBeenCalledWith(CLUB_A.id, ORG_ROLES["trainingTemplate.read"]);
    expect(listTemplates).toHaveBeenCalledWith(USER.id, CLUB_A.id);
    expect(listClubSessions).toHaveBeenCalledWith(USER.id, CLUB_A.id);
    expect(prisma.sessionLog.findMany).toHaveBeenCalledWith({
      where: { sessionId: { in: ["sess-group", "sess-custom"] } },
      select: { sessionId: true, athleteId: true },
    });
    expect(result).toEqual({
      status: "ready",
      clubs: [
        { id: CLUB_A.id, name: CLUB_A.name },
        { id: CLUB_B.id, name: CLUB_B.name },
      ],
      activeClub: CLUB_A,
      role: "manager",
      templates: [TEMPLATE],
      groups: [GROUP],
      athletes: [
        { id: "ath-1", label: "Ana (ana@stridesync.es)", groupIds: [GROUP.id] },
        { id: "ath-2", label: "bruno@stridesync.es", groupIds: [GROUP.id] },
      ],
      sessions: [
        {
          id: "sess-group",
          orgId: CLUB_A.id,
          origin: "template",
          sessionType: "rodaje",
          targetDistanceM: 10000,
          targetDurationS: 3000,
          targetPaceSPerKm: 300,
          scheduledDate: "2026-11-24",
          groupId: GROUP.id,
          groupName: GROUP.name,
          athleteId: null,
          athleteLabel: null,
          customizesSessionId: null,
          athleteStatus: null,
          hasLogs: true,
          loggedAthleteIds: ["ath-1"],
          customizedAthleteIds: ["ath-1"],
          hasActiveEvent: true,
        },
        {
          id: "sess-custom",
          orgId: CLUB_A.id,
          origin: "customized",
          sessionType: "intervalos",
          targetDistanceM: 8000,
          targetDurationS: null,
          targetPaceSPerKm: null,
          scheduledDate: "2026-11-24",
          groupId: null,
          groupName: null,
          athleteId: "ath-1",
          athleteLabel: "Ana (ana@stridesync.es)",
          customizesSessionId: "sess-group",
          athleteStatus: null,
          hasLogs: false,
          loggedAthleteIds: [],
          customizedAthleteIds: [],
          hasActiveEvent: false,
        },
      ],
      defaultStartDate: "2026-11-24",
      clubTimezone: "Europe/Madrid",
      hasHealthConsent: false,
    });
  });

  it("loads athlete schedule with group names and completion status without selecting rpe", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(prisma.membership.findMany).mockResolvedValue([
      { orgId: CLUB_B.id, organization: { name: CLUB_B.name, timezone: "Europe/Madrid" } },
    ] as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      healthConsentAt: new Date("2026-10-01T10:00:00Z"),
    } as never);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    listTemplates.mockResolvedValue([TEMPLATE]);
    getAthleteSchedule.mockResolvedValue([
      {
        id: "sess-1",
        orgId: CLUB_B.id,
        origin: "template",
        sessionType: "intervalos",
        targetDistanceM: 8000,
        targetDurationS: null,
        targetPaceSPerKm: null,
        scheduledAt: new Date("2026-11-23T23:00:00.000Z"),
        groupId: "grp-b",
        athleteId: null,
        sourceTemplateId: TEMPLATE.id,
        customizesSessionId: null,
      },
      {
        id: "sess-2",
        orgId: CLUB_B.id,
        origin: "free",
        sessionType: "rodaje",
        targetDistanceM: 5000,
        targetDurationS: null,
        targetPaceSPerKm: null,
        scheduledAt: new Date("2026-11-24T23:00:00.000Z"),
        groupId: null,
        athleteId: USER.id,
        sourceTemplateId: null,
        customizesSessionId: null,
      },
    ]);
    vi.mocked(prisma.group.findMany).mockResolvedValue([
      { id: "grp-b", name: "Grupo Trail" },
    ] as never);
    vi.mocked(prisma.sessionLog.findMany).mockResolvedValue([
      { sessionId: "sess-1", completed: true },
    ] as never);

    const result = await getTrainingPageData(CLUB_B.id);

    expect(requireOrgRole).toHaveBeenCalledWith(CLUB_B.id, ORG_ROLES["trainingTemplate.read"]);
    expect(getAthleteSchedule).toHaveBeenCalledWith(USER.id, CLUB_B.id);
    expect(prisma.sessionLog.findMany).toHaveBeenCalledWith({
      where: { athleteId: USER.id, sessionId: { in: ["sess-1", "sess-2"] } },
      select: { sessionId: true, completed: true },
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: USER.id },
      select: { healthConsentAt: true },
    });
    expect(result).toEqual({
      status: "ready",
      clubs: [{ id: CLUB_B.id, name: CLUB_B.name }],
      activeClub: CLUB_B,
      role: "athlete",
      templates: [TEMPLATE],
      groups: [],
      athletes: [],
      sessions: [
        {
          id: "sess-1",
          orgId: CLUB_B.id,
          origin: "template",
          sessionType: "intervalos",
          targetDistanceM: 8000,
          targetDurationS: null,
          targetPaceSPerKm: null,
          scheduledDate: "2026-11-24",
          groupId: "grp-b",
          groupName: "Grupo Trail",
          athleteId: null,
          athleteLabel: null,
          customizesSessionId: null,
          athleteStatus: "completed",
          hasLogs: true,
          loggedAthleteIds: [],
          customizedAthleteIds: [],
          hasActiveEvent: false,
        },
        {
          id: "sess-2",
          orgId: CLUB_B.id,
          origin: "free",
          sessionType: "rodaje",
          targetDistanceM: 5000,
          targetDurationS: null,
          targetPaceSPerKm: null,
          scheduledDate: "2026-11-25",
          groupId: null,
          groupName: null,
          athleteId: USER.id,
          athleteLabel: null,
          customizesSessionId: null,
          athleteStatus: "pending",
          hasLogs: false,
          loggedAthleteIds: [],
          customizedAthleteIds: [],
          hasActiveEvent: false,
        },
      ],
      defaultStartDate: "2026-11-24",
      clubTimezone: "Europe/Madrid",
      hasHealthConsent: true,
    });
  });

  it("returns hasHealthConsent false for an athlete without healthConsentAt", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(prisma.membership.findMany).mockResolvedValue([
      { orgId: CLUB_B.id, organization: { name: CLUB_B.name, timezone: "America/Mexico_City" } },
    ] as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      healthConsentAt: null,
    } as never);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    listTemplates.mockResolvedValue([]);
    getAthleteSchedule.mockResolvedValue([]);
    vi.mocked(prisma.sessionLog.findMany).mockResolvedValue([] as never);

    const result = await getTrainingPageData(CLUB_B.id);

    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(result.hasHealthConsent).toBe(false);
      expect(result.clubTimezone).toBe("America/Mexico_City");
    }
  });

  it("computes defaultStartDate in the club timezone rather than UTC", async () => {
    // 23:30 UTC on Nov 24 is already 00:30 on Nov 25 in Europe/Madrid (CET, UTC+1)
    vi.setSystemTime(new Date("2026-11-24T23:30:00Z"));
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(prisma.membership.findMany)
      .mockResolvedValueOnce([
        { orgId: CLUB_A.id, organization: { name: CLUB_A.name, timezone: "Europe/Madrid" } },
      ] as never)
      .mockResolvedValueOnce([] as never);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    listTemplates.mockResolvedValue([]);
    listClubSessions.mockResolvedValue([]);
    vi.mocked(prisma.group.findMany).mockResolvedValue([] as never);

    const result = await getTrainingPageData(CLUB_A.id.toUpperCase());

    expect(result.status).toBe("ready");
    if (result.status === "ready") {
      expect(result.defaultStartDate).toBe("2026-11-25");
      expect(result.activeClub).toEqual(CLUB_A);
    }
  });

  it("calls notFound instead of falling back to clubs[0] if activeOrgId is missing from memberships", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    vi.mocked(prisma.membership.findMany).mockResolvedValue([
      { orgId: CLUB_A.id, organization: { name: CLUB_A.name, timezone: "Europe/Madrid" } },
    ] as never);

    await expect(getTrainingPageData(CLUB_B.id)).rejects.toBeInstanceOf(NotFoundSignal);
    expect(listTemplates).not.toHaveBeenCalled();
  });

  it("propagates notFound when an explicit orgId is invalid or belongs to another club", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    vi.mocked(requireOrgRole).mockRejectedValue(new NotFoundSignal());

    await expect(getTrainingPageData("invalid-or-foreign-org")).rejects.toBeInstanceOf(NotFoundSignal);
    expect(requireOrgRole).toHaveBeenCalledWith(
      "invalid-or-foreign-org",
      ORG_ROLES["trainingTemplate.read"],
    );
    expect(listTemplates).not.toHaveBeenCalled();
  });

  it("returns no-club for a global admin without memberships and 404 when requesting an orgId", async () => {
    const admin = { ...USER, id: "admin-1", roleGlobal: "admin" as const };
    vi.mocked(requireAuth).mockResolvedValue(admin);
    vi.mocked(prisma.membership.findMany).mockResolvedValue([]);

    await expect(getTrainingPageData()).resolves.toEqual({ status: "no-club" });

    vi.mocked(requireOrgRole).mockRejectedValue(new NotFoundSignal());
    await expect(getTrainingPageData(CLUB_A.id)).rejects.toBeInstanceOf(NotFoundSignal);
    expect(requireOrgRole).toHaveBeenCalledWith(
      CLUB_A.id,
      ORG_ROLES["trainingTemplate.read"],
    );
  });
});
