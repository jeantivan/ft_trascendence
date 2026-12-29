import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound, forbidden } from "next/navigation";
import { calculateVolumeTrend } from "@/lib/analytics/volume-trend";
import { recordAudits } from "@/lib/gdpr/audit";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import {
  listTrainingTemplatesAction,
  getTrainingTemplateAction,
  createTrainingTemplateAction,
  updateTrainingTemplateAction,
  deleteTrainingTemplateAction,
  assignTrainingTemplateAction,
  getAthleteScheduleAction,
  listClubSessionsAction,
  createCustomizedSessionAction,
  updateManagerSessionAction,
  deleteManagerSessionAction,
  createFreeSessionAction,
  updateFreeSessionAction,
  deleteFreeSessionAction,
  createSessionLogAction,
  updateSessionLogAction,
  deleteSessionLogAction,
  createFreeSessionWithLogAction,
  getSessionLogAction,
  listSessionLogsForSessionAction,
  listAthleteSessionLogsAction,
  getOwnSessionLogAction,
  listOwnSessionLogsAction,
} from "@/lib/training/actions";
import {
  HEALTH_CONSENT_REQUIRED,
  SESSION_ALREADY_LOGGED,
  SESSION_LINKED_TO_EVENT,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
} from "@/lib/training/errors";
import {
  CUSTOMIZED_SESSION_CREATED,
  SESSION_LOG_CREATED,
  SESSION_LOG_DELETED,
  SESSION_LOG_UPDATED,
  TRAINING_SESSION_DELETED,
  TRAINING_SESSION_UPDATED,
  TRAINING_TEMPLATE_ASSIGNED,
  VOLUME_ALERT,
} from "@/lib/training/types";
import { notify } from "@/lib/notifications/notify";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { publish } from "@/lib/realtime/publish";
import { InMemoryTrainingRepository } from "../../support/in-memory-training-repository";

const repoHolder = vi.hoisted(() => ({
  current: null as InMemoryTrainingRepository | null,
}));

vi.mock("@/lib/training/prisma-training-repository", () => ({
  trainingRepository: new Proxy({} as InMemoryTrainingRepository, {
    get(_target, prop) {
      const instance = repoHolder.current!;
      const value = Reflect.get(instance, prop, instance);
      return typeof value === "function" ? value.bind(instance) : value;
    },
  }),
}));

vi.mock("@/lib/permissions/require-org-role", () => ({
  requireOrgRole: vi.fn(),
}));

vi.mock("@/lib/permissions/require-auth", () => ({
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/notifications/notify", () => ({
  notify: vi.fn(),
}));

vi.mock("@/lib/realtime/publish", () => ({
  publish: vi.fn(),
}));

vi.mock("@/lib/analytics/volume-trend", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/analytics/volume-trend")
  >();
  return {
    ...actual,
    calculateVolumeTrend: vi.fn(),
  };
});

vi.mock("@/lib/gdpr/audit", () => ({
  recordAudits: vi.fn(),
}));

class NextNavigationSignal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NextNavigationSignal";
  }
}

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NextNavigationSignal("NEXT_NOT_FOUND");
  }),
  forbidden: vi.fn(() => {
    throw new NextNavigationSignal("NEXT_FORBIDDEN");
  }),
}));

describe("Training Server Actions", () => {
  let repo: InMemoryTrainingRepository;

  const ORG_A = "org-1111-1111-1111-111111111111";
  const MANAGER_USER = {
    id: "usr-mgr1-1111-1111-111111111111",
    email: "manager@club.com",
    nick: "Coach",
    roleGlobal: "user" as const,
  };
  const ATHLETE_USER = {
    id: "usr-ath1-3333-3333-333333333333",
    email: "athlete@club.com",
    nick: "Runner",
    roleGlobal: "user" as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(calculateVolumeTrend).mockResolvedValue({
      currentWeekMeters: 10000,
      previousWeekMeters: 10000,
      deltaPercent: 0,
      volumeAlertTriggered: false,
    });
    repo = new InMemoryTrainingRepository();
    repoHolder.current = repo;

    repo.addMember(ORG_A, MANAGER_USER.id, "manager");
    repo.addMember(ORG_A, ATHLETE_USER.id, "athlete");
  });

  describe("listTrainingTemplatesAction", () => {
    it("calls requireOrgRole with trainingTemplate.read roles and returns templates", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      await repo.create({
        orgId: ORG_A,
        name: "Base Plan",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const result = await listTrainingTemplatesAction(ORG_A);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.read"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveLength(1);
        expect(result.data[0].name).toBe("Base Plan");
      }
    });

    it("propagates Next.js exception when requireOrgRole throws", async () => {
      vi.mocked(requireOrgRole).mockRejectedValueOnce(
        new NextNavigationSignal("NEXT_REDIRECT")
      );

      await expect(listTrainingTemplatesAction(ORG_A)).rejects.toThrow(
        NextNavigationSignal
      );
    });
  });

  describe("getTrainingTemplateAction", () => {
    it("returns template for manager", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const created = await repo.create({
        orgId: ORG_A,
        name: "Speed Work",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "intervalos", dayOffset: 1 }],
      });

      const result = await getTrainingTemplateAction(ORG_A, created.id);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.read"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe("Speed Work");
      }
    });

    it("triggers notFound() (404) when template is not found or belongs to another club", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      await expect(
        getTrainingTemplateAction(ORG_A, "non-existent-id")
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    });
  });

  describe("createTrainingTemplateAction", () => {
    it("calls requireOrgRole with trainingTemplate.write and creates template", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const input = {
        name: "Marathon Sub 3h",
        sessions: [
          { sessionType: "tirada_larga", dayOffset: 6, targetDistanceM: 30000 },
        ],
      };

      const result = await createTrainingTemplateAction(ORG_A, input);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.write"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe("Marathon Sub 3h");
        expect(result.data.sessions[0].position).toBe(0);
      }
    });

    it("returns { success: false, error } on validation error", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const invalidInput = { name: "", sessions: [] };

      const result = await createTrainingTemplateAction(ORG_A, invalidInput);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeDefined();
      }
    });

    it("returns { success: false, error, fieldErrors } when a session has inconsistent metrics", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const result = await createTrainingTemplateAction(ORG_A, {
        name: "Incoherent Plan",
        sessions: [
          { sessionType: "rodaje", dayOffset: 0 },
          {
            sessionType: "rodaje",
            dayOffset: 1,
            targetDistanceM: 10000,
            targetPaceSPerKm: 360,
            targetDurationS: 7200,
          },
        ],
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.fieldErrors).toEqual({
          sessions: {
            1: {
              metrics:
                "La distancia, el ritmo y la duración no son coherentes entre sí",
            },
          },
        });
      }
    });

    it("triggers forbidden() (403) if role is downgraded between requireOrgRole and TrainingService", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "manager",
      });

      await expect(
        createTrainingTemplateAction(ORG_A, {
          name: "Downgraded Role",
          sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
        })
      ).rejects.toThrow("NEXT_FORBIDDEN");
      expect(forbidden).toHaveBeenCalledOnce();
    });
  });

  describe("updateTrainingTemplateAction", () => {
    it("calls requireOrgRole with trainingTemplate.write and updates template", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const created = await repo.create({
        orgId: ORG_A,
        name: "Old Title",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const result = await updateTrainingTemplateAction(
        ORG_A,
        created.id,
        { name: "New Title" }
      );

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.write"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe("New Title");
      }
    });

    it("triggers notFound() (404) when updating template from another club", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const otherClubTemplate = await repo.create({
        orgId: "org-9999-9999-9999-999999999999",
        name: "Other Club Plan",
        createdBy: "other-manager",
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        updateTrainingTemplateAction(ORG_A, otherClubTemplate.id, {
          name: "Hijack",
        })
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    });
  });

  describe("deleteTrainingTemplateAction", () => {
    it("calls requireOrgRole with trainingTemplate.write and deletes template", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const created = await repo.create({
        orgId: ORG_A,
        name: "To Remove",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const result = await deleteTrainingTemplateAction(ORG_A, created.id);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.write"]
      );
      expect(result.success).toBe(true);
      expect(await repo.findById(created.id)).toBeNull();
    });

    it("triggers notFound() (404) when deleting template from another club", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      await expect(
        deleteTrainingTemplateAction(ORG_A, "missing-template-id")
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    });
  });

  describe("assignTrainingTemplateAction", () => {
    const GROUP_1 = "13500000-0000-4000-8000-000000000041";

    it("calls requireOrgRole with trainingTemplate.write, creates sessions, and notifies group athletes", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);

      const created = await repo.create({
        orgId: ORG_A,
        name: "10K Group Block",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 1, targetDistanceM: 6000 }],
      });

      const result = await assignTrainingTemplateAction(ORG_A, {
        templateId: created.id,
        groupId: GROUP_1,
        startDate: "2026-07-01",
      });

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["trainingTemplate.write"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveLength(1);
        expect(result.data[0].sourceTemplateId).toBe(created.id);
        expect(result.data[0].groupId).toBe(GROUP_1);
      }
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: ATHLETE_USER.id,
        type: TRAINING_TEMPLATE_ASSIGNED,
        payload: {
          orgId: ORG_A,
          templateId: created.id,
          groupId: GROUP_1,
        },
      });
    });

    it("propagates 403 when requireOrgRole rejects an athlete", async () => {
      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        forbidden();
      });

      await expect(
        assignTrainingTemplateAction(ORG_A, {
          templateId: "13500000-0000-4000-8000-000000000010",
          groupId: GROUP_1,
          startDate: "2026-07-01",
        })
      ).rejects.toThrow("NEXT_FORBIDDEN");
      expect(forbidden).toHaveBeenCalledOnce();
    });

    it("triggers notFound() (404) when group or template belongs to another club", async () => {
      const ORG_OTHER = "org-9999-9999-9999-999999999999";
      const OTHER_GROUP = "13500000-0000-4000-8000-000000000049";
      repo.addGroup(ORG_A, GROUP_1);
      repo.addGroup(ORG_OTHER, OTHER_GROUP);

      const created = await repo.create({
        orgId: ORG_A,
        name: "Club A Template",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });
      const otherClubTemplate = await repo.create({
        orgId: ORG_OTHER,
        name: "Other Club Template",
        createdBy: "other-manager",
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      await expect(
        assignTrainingTemplateAction(ORG_A, {
          templateId: created.id,
          groupId: OTHER_GROUP,
          startDate: "2026-07-01",
        })
      ).rejects.toThrow("NEXT_NOT_FOUND");

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      await expect(
        assignTrainingTemplateAction(ORG_A, {
          templateId: otherClubTemplate.id,
          groupId: GROUP_1,
          startDate: "2026-07-01",
        })
      ).rejects.toThrow("NEXT_NOT_FOUND");

      expect(notFound).toHaveBeenCalledTimes(2);
    });

    it("returns { success: false, error } on invalid startDate", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const result = await assignTrainingTemplateAction(ORG_A, {
        templateId: "13500000-0000-4000-8000-000000000010",
        groupId: GROUP_1,
        startDate: "2026-02-30",
      });

      expect(result.success).toBe(false);
    });

    it("returns { success: false, error } on duplicate assignment for same startDate without notifying twice", async () => {
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);

      const created = await repo.create({
        orgId: ORG_A,
        name: "No Double Click Plan",
        createdBy: MANAGER_USER.id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 5000 }],
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const first = await assignTrainingTemplateAction(ORG_A, {
        templateId: created.id,
        groupId: GROUP_1,
        startDate: "2026-07-01",
      });
      expect(first.success).toBe(true);

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const duplicate = await assignTrainingTemplateAction(ORG_A, {
        templateId: created.id,
        groupId: GROUP_1,
        startDate: "2026-07-01",
      });
      expect(duplicate.success).toBe(false);
      if (!duplicate.success) {
        expect(duplicate.error).toContain("ya está asignada");
      }
      expect(notify).toHaveBeenCalledTimes(1);
    });
  });

  const expectedScheduleReadRoles = ORG_ROLES["session.read"].filter((role) =>
    (ORG_ROLES["freeSession.read"] as readonly string[]).includes(role)
  );

  describe("getAthleteScheduleAction", () => {
    const GROUP_1 = "13700000-0000-4000-8000-000000000041";

    it("calls requireOrgRole with roles allowed for both session.read and freeSession.read", async () => {
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);

      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-01T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const customized = repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-01T09:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
        customizesSessionId: groupSession.id,
      });
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-10-02T08:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });

      const result = await getAthleteScheduleAction(ORG_A);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        expectedScheduleReadRoles
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.map((s) => s.id)).toEqual([
          customized.id,
          freeSession.id,
        ]);
      }
    });

    it("triggers notFound() (404) when an athlete requests another athlete's schedule", async () => {
      const OTHER_ATHLETE = "usr-ath2-4444-4444-4444-444444444444";
      repo.addMember(ORG_A, OTHER_ATHLETE, "athlete");

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });

      await expect(
        getAthleteScheduleAction(ORG_A, OTHER_ATHLETE)
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    });
  });

  describe("listClubSessionsAction", () => {
    it("calls requireOrgRole with roles allowed for both session.read and freeSession.read and returns all club sessions for a manager", async () => {
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-10-05T08:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const result = await listClubSessionsAction(ORG_A);

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        expectedScheduleReadRoles
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.map((s) => s.id)).toEqual([freeSession.id]);
      }
    });

    it("triggers forbidden() (403) when an athlete calls listClubSessionsAction", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });

      await expect(listClubSessionsAction(ORG_A)).rejects.toThrow(
        "NEXT_FORBIDDEN"
      );
      expect(forbidden).toHaveBeenCalledOnce();
    });
  });

  describe("Manager session write actions (#138)", () => {
    const GROUP_1 = "13800000-0000-4000-8000-000000000041";
    const VALID_ATHLETE_ID = "13800000-0000-4000-8000-000000000021";

    beforeEach(() => {
      repo.addMember(ORG_A, VALID_ATHLETE_ID, "athlete");
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(VALID_ATHLETE_ID, GROUP_1);
    });

    it("createCustomizedSessionAction uses session.write, creates customized session, and notifies athlete", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });

      const result = await createCustomizedSessionAction(ORG_A, {
        athleteId: VALID_ATHLETE_ID,
        sessionType: "intervalos",
        scheduledAt: "2026-10-15",
        targetDistanceM: 8000,
      });

      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["session.write"]
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.origin).toBe("customized");
        expect(result.data.athleteId).toBe(VALID_ATHLETE_ID);
        expect(notify).toHaveBeenCalledWith(expect.anything(), {
          userId: VALID_ATHLETE_ID,
          type: CUSTOMIZED_SESSION_CREATED,
          payload: {
            orgId: ORG_A,
            sessionId: result.data.id,
            athleteId: VALID_ATHLETE_ID,
          },
        });
      }
    });

    it("updateManagerSessionAction and deleteManagerSessionAction notify group athletes and return SESSION_ALREADY_LOGGED code when logged", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-20T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const updated = await updateManagerSessionAction(ORG_A, groupSession.id, {
        sessionType: "cuestas",
      });
      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["session.write"]
      );
      expect(updated.success).toBe(true);
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: VALID_ATHLETE_ID,
        type: TRAINING_SESSION_UPDATED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          groupId: GROUP_1,
        },
      });

      // Once logged, both update and delete return { success: false, code: SESSION_ALREADY_LOGGED }
      repo.seedSessionLog(groupSession.id, VALID_ATHLETE_ID);

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const blockedUpdate = await updateManagerSessionAction(
        ORG_A,
        groupSession.id,
        { sessionType: "fartlek" }
      );
      expect(blockedUpdate.success).toBe(false);
      if (!blockedUpdate.success) {
        expect(blockedUpdate.code).toBe(SESSION_ALREADY_LOGGED);
      }

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const blockedDelete = await deleteManagerSessionAction(
        ORG_A,
        groupSession.id
      );
      expect(blockedDelete.success).toBe(false);
      if (!blockedDelete.success) {
        expect(blockedDelete.code).toBe(SESSION_ALREADY_LOGGED);
      }

      // Session linked to an uncancelled Event returns { success: false, code: SESSION_LINKED_TO_EVENT }
      const eventSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-22T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      repo.seedLinkedEvent(eventSession.id, null);
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const blockedByEvent = await deleteManagerSessionAction(
        ORG_A,
        eventSession.id
      );
      expect(blockedByEvent.success).toBe(false);
      if (!blockedByEvent.success) {
        expect(blockedByEvent.code).toBe(SESSION_LINKED_TO_EVENT);
      }

      // Unlogged session can be deleted and emits TRAINING_SESSION_DELETED
      const deletableSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-21T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const deleted = await deleteManagerSessionAction(
        ORG_A,
        deletableSession.id
      );
      expect(deleted.success).toBe(true);
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: VALID_ATHLETE_ID,
        type: TRAINING_SESSION_DELETED,
        payload: {
          orgId: ORG_A,
          sessionId: deletableSession.id,
          groupId: GROUP_1,
        },
      });
    });

    it("triggers forbidden() on active athlete free session and notFound() on missing or other-club session", async () => {
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-10-25T08:00:00.000Z"),
        athleteId: VALID_ATHLETE_ID,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      await expect(
        updateManagerSessionAction(ORG_A, freeSession.id, {
          sessionType: "rodaje",
        })
      ).rejects.toThrow("NEXT_FORBIDDEN");
      expect(forbidden).toHaveBeenCalledOnce();

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      await expect(
        deleteManagerSessionAction(ORG_A, "13800000-0000-4000-8000-000000000999")
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    });
  });

  describe("Athlete Free Session actions (#139)", () => {
    const GROUP_1 = "13900000-0000-4000-8000-000000000041";
    const OTHER_ATHLETE = "13900000-0000-4000-8000-000000000022";

    beforeEach(() => {
      repo.addMember(ORG_A, OTHER_ATHLETE, "athlete");
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);
    });

    it("uses freeSession.write to create, update, and delete the athlete's own Free Session without notifying", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const created = await createFreeSessionAction(ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-15",
        targetDistanceM: 10000,
        targetPaceSPerKm: 360,
        targetDurationS: 3600,
      });
      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["freeSession.write"]
      );
      expect(created.success).toBe(true);
      if (!created.success) {
        return;
      }
      expect(created.data.origin).toBe("free");
      expect(created.data.athleteId).toBe(ATHLETE_USER.id);

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const updated = await updateFreeSessionAction(ORG_A, created.data.id, {
        sessionType: "fartlek",
        targetPaceSPerKm: null,
      });
      expect(updated.success).toBe(true);
      if (updated.success) {
        expect(updated.data.sessionType).toBe("fartlek");
        expect(updated.data.targetDistanceM).toBe(10000);
        expect(updated.data.targetPaceSPerKm).toBeNull();
      }

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const deleted = await deleteFreeSessionAction(ORG_A, created.data.id);
      expect(deleted.success).toBe(true);
      expect(notify).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it("returns { success: false, error } on validation or merged metric coherence errors", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const invalidCreate = await createFreeSessionAction(ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-15",
        targetDistanceM: 10000,
        targetPaceSPerKm: 360,
        targetDurationS: 7200,
      });
      expect(invalidCreate.success).toBe(false);

      const session = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetPaceSPerKm: 360,
        targetDurationS: 3600,
        scheduledAt: new Date("2026-11-16T08:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const invalidPartialUpdate = await updateFreeSessionAction(
        ORG_A,
        session.id,
        { targetDistanceM: 5000 }
      );
      expect(invalidPartialUpdate.success).toBe(false);
    });

    it("propagates 403/404 from requireOrgRole and translates domain forbidden/notFound errors", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-11-17T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const otherAthleteFree = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-11-18T08:00:00.000Z"),
        athleteId: OTHER_ATHLETE,
      });

      // Manager rejected by requireOrgRole -> 403
      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        forbidden();
      });
      await expect(
        createFreeSessionAction(ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-11-19",
        })
      ).rejects.toThrow("NEXT_FORBIDDEN");

      // Non-member rejected by requireOrgRole -> 404
      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        notFound();
      });
      await expect(
        deleteFreeSessionAction(ORG_A, otherAthleteFree.id)
      ).rejects.toThrow("NEXT_NOT_FOUND");

      // Athlete trying to edit/delete a visible group template session -> 403
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      await expect(
        updateFreeSessionAction(ORG_A, groupSession.id, {
          sessionType: "fartlek",
        })
      ).rejects.toThrow("NEXT_FORBIDDEN");

      // Athlete trying to edit/delete another athlete's Free Session -> 404
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      await expect(
        deleteFreeSessionAction(ORG_A, otherAthleteFree.id)
      ).rejects.toThrow("NEXT_NOT_FOUND");

      expect(forbidden).toHaveBeenCalledTimes(2);
      expect(notFound).toHaveBeenCalledTimes(2);
    });
  });

  describe("SessionLog and one-step Free Session with Log actions (#142)", () => {
    const GROUP_1 = "grp-1111-1111-1111-111111111111";
    const OTHER_ATHLETE = "usr-ath2-4444-4444-444444444444";

    beforeEach(() => {
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);
      repo.addMember(ORG_A, OTHER_ATHLETE, "athlete");
    });

    it("supports create, update, and delete SessionLog actions with health consent error codes and conflict codes", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-05T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // Missing health consent -> { success: false, code: HEALTH_CONSENT_REQUIRED }
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const consentDenied = await createSessionLogAction(ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
      });
      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.write"]
      );
      expect(consentDenied).toMatchObject({
        success: false,
        code: HEALTH_CONSENT_REQUIRED,
      });

      // Create with inline consent grant succeeds
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const created = await createSessionLogAction(ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
        distanceM: 10000,
        durationS: 3000,
        grantHealthConsent: true,
      });
      expect(created.success).toBe(true);
      if (!created.success) return;
      expect(created.data.log.rpe).toBe(7);
      expect(created.data.volumeAlertCrossed).toBe(false);
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: MANAGER_USER.id,
        type: SESSION_LOG_CREATED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        },
      });
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        ANALYTICS_UPDATED_CHANNEL,
        {
          orgId: ORG_A,
          athleteId: ATHLETE_USER.id,
          sessionId: groupSession.id,
        }
      );
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        HEALTH_CONSENT_UPDATED_CHANNEL,
        {
          athleteId: ATHLETE_USER.id,
        }
      );

      // Duplicate create -> { success: false, code: SESSION_LOG_ALREADY_EXISTS }
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const duplicate = await createSessionLogAction(ORG_A, groupSession.id, {
        completed: true,
      });
      expect(duplicate).toMatchObject({
        success: false,
        code: SESSION_LOG_ALREADY_EXISTS,
      });

      // Update action validates role, updates metrics, and returns Volume Alert when crossing > 10%
      vi.mocked(calculateVolumeTrend).mockResolvedValueOnce({
        currentWeekMeters: 12000,
        previousWeekMeters: 10000,
        deltaPercent: 20,
        volumeAlertTriggered: true,
      });
      vi.mocked(notify).mockClear();
      vi.mocked(publish).mockClear();
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const updated = await updateSessionLogAction(ORG_A, groupSession.id, {
        distanceM: 12000,
      });
      expect(requireOrgRole).toHaveBeenLastCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.write"]
      );
      expect(updated.success).toBe(true);
      if (updated.success) {
        expect(updated.data.log.distanceM).toBe(12000);
        expect(updated.data.log.rpe).toBe(7);
        expect(updated.data.volumeAlertCrossed).toBe(true);
        expect(updated.data.volumeTrend?.deltaPercent).toBe(20);
      }
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: MANAGER_USER.id,
        type: SESSION_LOG_UPDATED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        },
      });
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: ATHLETE_USER.id,
        type: VOLUME_ALERT,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        },
      });
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: MANAGER_USER.id,
        type: VOLUME_ALERT,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        },
      });
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        ANALYTICS_UPDATED_CHANNEL,
        {
          orgId: ORG_A,
          athleteId: ATHLETE_USER.id,
          sessionId: groupSession.id,
        }
      );

      // Validation error on update (incomplete without clearing RPE) -> { success: false, error }
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const invalidUpdate = await updateSessionLogAction(ORG_A, groupSession.id, {
        completed: false,
      });
      expect(invalidUpdate.success).toBe(false);

      // Delete action validates role, deletes log, and notifies Manager
      vi.mocked(notify).mockClear();
      vi.mocked(publish).mockClear();
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const deleted = await deleteSessionLogAction(ORG_A, groupSession.id);
      expect(requireOrgRole).toHaveBeenLastCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.write"]
      );
      expect(deleted).toEqual({ success: true, data: undefined });
      expect(notify).toHaveBeenCalledWith(expect.anything(), {
        userId: MANAGER_USER.id,
        type: SESSION_LOG_DELETED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        },
      });
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith(
        expect.anything(),
        ANALYTICS_UPDATED_CHANNEL,
        {
          orgId: ORG_A,
          athleteId: ATHLETE_USER.id,
          sessionId: groupSession.id,
        }
      );
    });

    it("supports createFreeSessionWithLogAction and translates health consent and validation errors", async () => {
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const denied = await createFreeSessionWithLogAction(ORG_A, {
        sessionType: "fartlek",
        scheduledAt: "2026-12-06",
        completed: true,
        rpe: 8,
      });
      expect(requireOrgRole).toHaveBeenCalledWith(ORG_A, ["athlete"]);
      expect(denied).toMatchObject({
        success: false,
        code: HEALTH_CONSENT_REQUIRED,
      });

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const invalidRpe = await createFreeSessionWithLogAction(ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-12-06",
        completed: false,
        rpe: 5,
      });
      expect(invalidRpe.success).toBe(false);

      vi.mocked(notify).mockClear();
      vi.mocked(publish).mockClear();
      vi.mocked(calculateVolumeTrend).mockResolvedValueOnce({
        currentWeekMeters: 16200,
        previousWeekMeters: 10000,
        deltaPercent: 62,
        volumeAlertTriggered: true,
      });
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const created = await createFreeSessionWithLogAction(ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-12-06",
        targetDistanceM: 8000,
        completed: true,
        rpe: 6,
        distanceM: 8100,
        durationS: 2430,
        grantHealthConsent: true,
      });
      expect(created.success).toBe(true);
      if (created.success) {
        expect(created.data.session.origin).toBe("free");
        expect(created.data.log.rpe).toBe(6);
        expect(created.data.volumeAlertCrossed).toBe(true);
        const expectedPayload = {
          orgId: ORG_A,
          sessionId: created.data.session.id,
          sessionLogId: created.data.log.id,
          athleteId: ATHLETE_USER.id,
        };
        expect(notify).toHaveBeenCalledWith(expect.anything(), {
          userId: MANAGER_USER.id,
          type: SESSION_LOG_CREATED,
          payload: expectedPayload,
        });
        expect(notify).toHaveBeenCalledWith(expect.anything(), {
          userId: ATHLETE_USER.id,
          type: VOLUME_ALERT,
          payload: expectedPayload,
        });
        expect(notify).toHaveBeenCalledWith(expect.anything(), {
          userId: MANAGER_USER.id,
          type: VOLUME_ALERT,
          payload: expectedPayload,
        });
        expect(publish).toHaveBeenCalledWith(
          expect.anything(),
          ANALYTICS_UPDATED_CHANNEL,
          {
            orgId: ORG_A,
            athleteId: ATHLETE_USER.id,
            sessionId: created.data.session.id,
          }
        );
        expect(publish).toHaveBeenCalledWith(
          expect.anything(),
          HEALTH_CONSENT_UPDATED_CHANNEL,
          {
            athleteId: ATHLETE_USER.id,
          }
        );

        // Editing sessionType on logged Free Session publishes analytics_updated
        vi.mocked(publish).mockClear();
        vi.mocked(requireOrgRole).mockResolvedValueOnce({
          user: ATHLETE_USER,
          role: "athlete",
        });
        const updatedFree = await updateFreeSessionAction(
          ORG_A,
          created.data.session.id,
          { sessionType: "intervalos" }
        );
        expect(updatedFree.success).toBe(true);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(
          expect.anything(),
          ANALYTICS_UPDATED_CHANNEL,
          {
            orgId: ORG_A,
            athleteId: ATHLETE_USER.id,
            sessionId: created.data.session.id,
          }
        );

        // Deleting logged Free Session cascades log removal and publishes analytics_updated
        vi.mocked(publish).mockClear();
        vi.mocked(requireOrgRole).mockResolvedValueOnce({
          user: ATHLETE_USER,
          role: "athlete",
        });
        const deletedFree = await deleteFreeSessionAction(
          ORG_A,
          created.data.session.id
        );
        expect(deletedFree).toEqual({ success: true, data: undefined });
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(
          expect.anything(),
          ANALYTICS_UPDATED_CHANNEL,
          {
            orgId: ORG_A,
            athleteId: ATHLETE_USER.id,
            sessionId: created.data.session.id,
          }
        );
      }
    });

    it("propagates 403/404 from requireOrgRole, translates notFound/substituted errors, and blocks Manager/other-Athlete writes", async () => {
      const otherAthleteFree = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-07T08:00:00.000Z"),
        athleteId: OTHER_ATHLETE,
      });
      const substitutedGroup = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-08T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-08T08:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
        customizesSessionId: substitutedGroup.id,
      });

      // Manager rejected by requireOrgRole -> 403
      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        forbidden();
      });
      await expect(
        createSessionLogAction(ORG_A, substitutedGroup.id, { completed: true })
      ).rejects.toThrow("NEXT_FORBIDDEN");

      // Non-member rejected by requireOrgRole -> 404
      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        notFound();
      });
      await expect(
        createFreeSessionWithLogAction(ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-12-07",
          completed: true,
        })
      ).rejects.toThrow("NEXT_NOT_FOUND");

      // Athlete trying to log another Athlete's session -> 404
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      await expect(
        createSessionLogAction(ORG_A, otherAthleteFree.id, { completed: true })
      ).rejects.toThrow("NEXT_NOT_FOUND");

      // Athlete trying to log a substituted group session -> 409 SESSION_SUBSTITUTED
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const substituted = await createSessionLogAction(
        ORG_A,
        substitutedGroup.id,
        { completed: true }
      );
      expect(substituted).toMatchObject({
        success: false,
        code: SESSION_SUBSTITUTED,
      });

      expect(forbidden).toHaveBeenCalledTimes(1);
      expect(notFound).toHaveBeenCalledTimes(2);
    });
  });

  describe("SessionLog read actions and AuditLog (#143)", () => {
    const GROUP_1 = "grp-1430-1111-1111-111111111111";
    const OTHER_ATHLETE = "usr-ath2-4444-4444-444444444444";

    beforeEach(() => {
      repo.addGroup(ORG_A, GROUP_1);
      repo.addAthleteToGroup(ATHLETE_USER.id, GROUP_1);
      repo.addMember(ORG_A, OTHER_ATHLETE, "athlete");
      repo.addAthleteToGroup(OTHER_ATHLETE, GROUP_1);
      repo.setHealthConsent(ATHLETE_USER.id, new Date("2026-11-01T00:00:00Z"));
    });

    async function seedLoggedGroupSession() {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-10T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const createdLog = await repo.createSessionLog({
        orgId: ORG_A,
        sessionId: groupSession.id,
        athleteId: ATHLETE_USER.id,
        completed: true,
        rpe: 8,
        distanceM: 10000,
        durationS: 3000,
        extra: null,
      });
      return { groupSession, createdLog };
    }

    it("lets an Athlete read own logs via getSessionLogAction and listSessionLogsForSessionAction without writing AuditLog", async () => {
      const { groupSession, createdLog } = await seedLoggedGroupSession();

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const ownRead = await getSessionLogAction(ORG_A, groupSession.id);
      expect(requireOrgRole).toHaveBeenCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.read"]
      );
      expect(ownRead.success).toBe(true);
      if (ownRead.success) {
        expect(ownRead.data?.id).toBe(createdLog.id);
      }

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: ATHLETE_USER,
        role: "athlete",
      });
      const athleteBySession = await listSessionLogsForSessionAction(
        ORG_A,
        groupSession.id
      );
      expect(athleteBySession.success).toBe(true);
      if (athleteBySession.success) {
        expect(athleteBySession.data.map((l) => l.id)).toEqual([createdLog.id]);
      }
      expect(recordAudits).not.toHaveBeenCalled();
    });

    it("returns validation errors when Manager omits athleteId or passes an invalid limit", async () => {
      const { groupSession } = await seedLoggedGroupSession();

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const missingAthleteSingle = await getSessionLogAction(
        ORG_A,
        groupSession.id
      );
      expect(missingAthleteSingle.success).toBe(false);

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const missingAthleteList = await listAthleteSessionLogsAction(ORG_A);
      expect(missingAthleteList.success).toBe(false);

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const invalidLimit = await listAthleteSessionLogsAction(
        ORG_A,
        ATHLETE_USER.id,
        0
      );
      expect(invalidLimit.success).toBe(false);
      expect(recordAudits).not.toHaveBeenCalled();
    });

    it("writes batched AuditLog entries when a Manager reads logs via get, list-by-session, and list-by-athlete actions", async () => {
      const { groupSession, createdLog } = await seedLoggedGroupSession();
      const expectedAuditEntry = {
        actorId: MANAGER_USER.id,
        actorRole: "manager",
        subjectId: ATHLETE_USER.id,
        action: "read",
        resource: "session_log",
        resourceId: createdLog.id,
      };

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const mgrRead = await getSessionLogAction(
        ORG_A,
        groupSession.id,
        ATHLETE_USER.id
      );
      expect(mgrRead.success).toBe(true);
      expect(recordAudits).toHaveBeenCalledTimes(1);
      expect(recordAudits).toHaveBeenCalledWith(expect.anything(), [
        expectedAuditEntry,
      ]);

      vi.mocked(recordAudits).mockClear();
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const bySession = await listSessionLogsForSessionAction(
        ORG_A,
        groupSession.id,
        50
      );
      expect(requireOrgRole).toHaveBeenLastCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.read"]
      );
      expect(bySession.success).toBe(true);
      if (bySession.success) {
        expect(bySession.data.map((l) => l.id)).toEqual([createdLog.id]);
      }
      expect(recordAudits).toHaveBeenCalledTimes(1);
      expect(recordAudits).toHaveBeenCalledWith(expect.anything(), [
        expectedAuditEntry,
      ]);

      vi.mocked(recordAudits).mockClear();
      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: MANAGER_USER,
        role: "manager",
      });
      const byAthlete = await listAthleteSessionLogsAction(
        ORG_A,
        ATHLETE_USER.id,
        50
      );
      expect(requireOrgRole).toHaveBeenLastCalledWith(
        ORG_A,
        ORG_ROLES["sessionMetrics.read"]
      );
      expect(byAthlete.success).toBe(true);
      if (byAthlete.success) {
        expect(byAthlete.data.map((l) => l.id)).toEqual([createdLog.id]);
      }
      expect(recordAudits).toHaveBeenCalledTimes(1);
      expect(recordAudits).toHaveBeenCalledWith(expect.anything(), [
        expectedAuditEntry,
      ]);
    });

    it("returns 404 for Admins, outsiders, and Athletes attempting to read a peer's logs without auditing", async () => {
      const { groupSession } = await seedLoggedGroupSession();

      vi.mocked(requireOrgRole).mockImplementationOnce(() => {
        notFound();
      });
      await expect(
        getSessionLogAction(ORG_A, groupSession.id, ATHLETE_USER.id)
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(recordAudits).not.toHaveBeenCalled();

      vi.mocked(requireOrgRole).mockResolvedValueOnce({
        user: { ...ATHLETE_USER, id: OTHER_ATHLETE },
        role: "athlete",
      });
      await expect(
        listAthleteSessionLogsAction(ORG_A, ATHLETE_USER.id)
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(recordAudits).not.toHaveBeenCalled();
    });

    it("allows ex-members to read own logs via getOwnSessionLogAction and listOwnSessionLogsAction through requireAuth", async () => {
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-11T08:00:00.000Z"),
        athleteId: ATHLETE_USER.id,
      });
      const createdLog = await repo.createSessionLog({
        orgId: ORG_A,
        sessionId: freeSession.id,
        athleteId: ATHLETE_USER.id,
        completed: true,
        rpe: 7,
        distanceM: 7000,
        durationS: 2100,
        extra: null,
      });

      // Athlete leaves the club
      repo.removeMember(ORG_A, ATHLETE_USER.id);

      vi.mocked(requireAuth).mockResolvedValueOnce(ATHLETE_USER);
      const ownSingle = await getOwnSessionLogAction(ORG_A, freeSession.id);
      expect(requireAuth).toHaveBeenCalledTimes(1);
      expect(ownSingle.success).toBe(true);
      if (ownSingle.success) {
        expect(ownSingle.data.id).toBe(createdLog.id);
      }

      vi.mocked(requireAuth).mockResolvedValueOnce(ATHLETE_USER);
      const ownList = await listOwnSessionLogsAction(undefined, 20);
      expect(ownList.success).toBe(true);
      if (ownList.success) {
        expect(ownList.data.map((l) => l.id)).toEqual([createdLog.id]);
      }
      expect(recordAudits).not.toHaveBeenCalled();

      // Another user calling getOwnSessionLogAction on a session they did not log -> 404
      vi.mocked(requireAuth).mockResolvedValueOnce({
        ...ATHLETE_USER,
        id: OTHER_ATHLETE,
      });
      await expect(
        getOwnSessionLogAction(ORG_A, freeSession.id)
      ).rejects.toThrow("NEXT_NOT_FOUND");
    });
  });
});
