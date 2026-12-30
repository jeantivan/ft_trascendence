import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditEntry } from "@/lib/gdpr/audit";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import type { RealtimeEvent } from "@/lib/realtime/hub";
import {
  InMemoryTrainingRepository,
  IN_MEMORY_TX_TOKEN,
} from "../../support/in-memory-training-repository";
import { TrainingService } from "@/lib/training/training-service";
import {
  HEALTH_CONSENT_REQUIRED,
  HealthConsentRequiredError,
  SESSION_ALREADY_LOGGED,
  SESSION_LINKED_TO_EVENT,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
  TrainingConflictError,
  TrainingForbiddenError,
  TrainingNotFoundError,
  TrainingValidationError,
} from "@/lib/training/errors";
import {
  CUSTOMIZED_SESSION_CREATED,
  CUSTOMIZED_SESSION_DELETED,
  CUSTOMIZED_SESSION_UPDATED,
  SESSION_LOG_CREATED,
  SESSION_LOG_DELETED,
  SESSION_LOG_UPDATED,
  TRAINING_SESSION_DELETED,
  TRAINING_SESSION_UPDATED,
  TRAINING_TEMPLATE_ASSIGNED,
  TRAINING_TEMPLATE_CREATED,
  TRAINING_TEMPLATE_DELETED,
  TRAINING_TEMPLATE_UPDATED,
  VOLUME_ALERT,
  type SessionLogAuditRecorder,
  type TrainingNotifyInput,
  type TrainingRealtimePublisher,
  type VolumeTrend,
  type VolumeTrendCalculator,
} from "@/lib/training/types";

describe("TrainingService", () => {
  let repo: InMemoryTrainingRepository;
  let service: TrainingService;
  let notifiedCalls: Array<{ tx: unknown; input: TrainingNotifyInput }>;
  let publishedEvents: Array<{
    tx: unknown;
    channel: string;
    payload: RealtimeEvent["payload"];
  }>;
  let auditBatches: Array<{ tx: unknown; entries: AuditEntry[] }>;
  let volumeTrendCalls: Array<{
    athleteId: string;
    date: Date;
    orgId: string;
    tx: unknown;
  }>;
  let nextVolumeTrend: VolumeTrend;
  let mockVolumeTrendCalculator: VolumeTrendCalculator;
  let mockAuditor: SessionLogAuditRecorder;
  let mockPublisher: TrainingRealtimePublisher;

  const ORG_A = "13400000-0000-4000-8000-000000000001";
  const ORG_OTHER = "13400000-0000-4000-8000-000000000099";
  const MANAGER_1 = "13400000-0000-4000-8000-000000000011";
  const MANAGER_2 = "13400000-0000-4000-8000-000000000012";
  const MANAGER_3 = "13400000-0000-4000-8000-000000000013";
  const ATHLETE_1 = "13400000-0000-4000-8000-000000000021";
  const STRANGER = "13400000-0000-4000-8000-000000000031";
  const GROUP_1 = "13400000-0000-4000-8000-000000000041";

  beforeEach(() => {
    repo = new InMemoryTrainingRepository();
    notifiedCalls = [];
    publishedEvents = [];
    auditBatches = [];
    volumeTrendCalls = [];
    nextVolumeTrend = {
      currentWeekMeters: 10000,
      previousWeekMeters: 10000,
      deltaPercent: 0,
      volumeAlertTriggered: false,
    };

    const mockNotifier = vi.fn(
      async (tx: unknown, input: TrainingNotifyInput): Promise<bigint | null> => {
        notifiedCalls.push({ tx, input });
        return BigInt(notifiedCalls.length);
      }
    );
    mockPublisher = vi.fn(
      async (
        tx: unknown,
        channel: string,
        payload: RealtimeEvent["payload"]
      ): Promise<void> => {
        publishedEvents.push({ tx, channel, payload });
      }
    );
    mockVolumeTrendCalculator = vi.fn(
      async (
        athleteId: string,
        date: Date,
        orgId: string,
        tx?: unknown
      ): Promise<VolumeTrend> => {
        volumeTrendCalls.push({ athleteId, date, orgId, tx });
        return { ...nextVolumeTrend };
      }
    );
    mockAuditor = vi.fn(async (tx: unknown, entries: readonly AuditEntry[]) => {
      auditBatches.push({ tx, entries: [...entries] });
    });

    service = new TrainingService(repo, mockNotifier, {
      calculateVolumeTrend: mockVolumeTrendCalculator,
      recordAudits: mockAuditor,
      publishEvent: mockPublisher,
    });

    repo.addMember(ORG_A, MANAGER_1, "manager");
    repo.addMember(ORG_A, MANAGER_2, "manager");
    repo.addMember(ORG_A, ATHLETE_1, "athlete");
    repo.addGroup(ORG_A, GROUP_1);
    repo.addAthleteToGroup(ATHLETE_1, GROUP_1);
  });

  describe("listTemplates and getTemplate", () => {
    it("returns all templates for manager and only assigned for athlete", async () => {
      const t1 = await repo.create({
        orgId: ORG_A,
        name: "Plantilla 1",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });
      const t2 = await repo.create({
        orgId: ORG_A,
        name: "Plantilla 2",
        createdBy: MANAGER_2,
        sessions: [{ sessionType: "fartlek", dayOffset: 1 }],
      });

      // Manager sees both
      const managerTemplates = await service.listTemplates(MANAGER_1, ORG_A);
      expect(managerTemplates).toHaveLength(2);
      expect(managerTemplates.map((t) => t.id)).toEqual(
        expect.arrayContaining([t1.id, t2.id])
      );

      // Athlete sees none before assignment
      const athleteBefore = await service.listTemplates(ATHLETE_1, ORG_A);
      expect(athleteBefore).toHaveLength(0);

      // Athlete gets 404 if trying to read an unassigned template directly
      await expect(service.getTemplate(ATHLETE_1, ORG_A, t1.id)).rejects.toThrow(
        TrainingNotFoundError
      );

      // Assign t1 to Athlete's group
      repo.seedTemplateAssignment(GROUP_1, t1.id);

      const athleteAfter = await service.listTemplates(ATHLETE_1, ORG_A);
      expect(athleteAfter).toHaveLength(1);
      expect(athleteAfter[0].id).toBe(t1.id);

      // Now Athlete can get t1
      const athleteT1 = await service.getTemplate(ATHLETE_1, ORG_A, t1.id);
      expect(athleteT1.id).toBe(t1.id);
    });

    it("throws 404 if actor is not member of the club", async () => {
      await expect(service.listTemplates(STRANGER, ORG_A)).rejects.toThrow(
        TrainingNotFoundError
      );
    });

    it("throws 404 if template belongs to another club", async () => {
      const otherOrgTemplate = await repo.create({
        orgId: ORG_OTHER,
        name: "Other Org Template",
        createdBy: STRANGER,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        service.getTemplate(MANAGER_1, ORG_A, otherOrgTemplate.id)
      ).rejects.toThrow(TrainingNotFoundError);
    });
  });

  describe("createTemplate", () => {
    it("allows manager to create template and notifies other managers with only IDs", async () => {
      const created = await service.createTemplate(MANAGER_1, ORG_A, {
        name: "Media Maratón Sub 1:45",
        sessions: [
          { sessionType: "rodaje", dayOffset: 1, targetDistanceM: 8000 },
          { sessionType: "intervalos", dayOffset: 3, targetDistanceM: 10000 },
        ],
      });

      expect(created.id).toBeDefined();
      expect(created.name).toBe("Media Maratón Sub 1:45");
      expect(created.sessions).toHaveLength(2);
      expect(created.sessions[0].position).toBe(0);
      expect(created.sessions[1].position).toBe(1);

      // Notification check
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].tx).toBe(IN_MEMORY_TX_TOKEN);
      expect(notifiedCalls[0].input).toEqual({
        userId: MANAGER_2,
        type: TRAINING_TEMPLATE_CREATED,
        payload: {
          orgId: ORG_A,
          templateId: created.id,
        },
      });
      // Verify payload contains only *Id keys and NO health data or feedback
      expect(
        Object.keys(notifiedCalls[0].input.payload).every((key) =>
          key.endsWith("Id")
        )
      ).toBe(true);
    });

    it("notifies each other manager once and skips when actor is the only manager", async () => {
      repo.addMember(ORG_A, MANAGER_3, "manager");

      const created = await service.createTemplate(MANAGER_1, ORG_A, {
        name: "Multi-Manager Plan",
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      expect(notifiedCalls).toHaveLength(2);
      expect(notifiedCalls.map((call) => call.input.userId)).toEqual(
        expect.arrayContaining([MANAGER_2, MANAGER_3])
      );
      for (const call of notifiedCalls) {
        expect(call.tx).toBe(IN_MEMORY_TX_TOKEN);
        expect(call.input.type).toBe(TRAINING_TEMPLATE_CREATED);
        expect(call.input.payload).toEqual({
          orgId: ORG_A,
          templateId: created.id,
        });
      }

      notifiedCalls.length = 0;
      const soloRepo = new InMemoryTrainingRepository();
      soloRepo.addMember(ORG_A, MANAGER_1, "manager");
      const soloService = new TrainingService(soloRepo, async (tx, input) => {
        notifiedCalls.push({ tx, input });
        return BigInt(1);
      });

      await soloService.createTemplate(MANAGER_1, ORG_A, {
        name: "Solo Manager Plan",
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      expect(notifiedCalls).toHaveLength(0);
    });

    it("rolls back template creation if transactional notifier throws", async () => {
      const failingService = new TrainingService(repo, async () => {
        throw new Error("Notification failure");
      });

      await expect(
        failingService.createTemplate(MANAGER_1, ORG_A, {
          name: "Rolled back plan",
          sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
        })
      ).rejects.toThrow("Notification failure");

      expect(await repo.listForManager(ORG_A)).toHaveLength(0);
    });

    it("rejects athlete with 403 Forbidden", async () => {
      await expect(
        service.createTemplate(ATHLETE_1, ORG_A, {
          name: "Intento Atleta",
          sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
        })
      ).rejects.toThrow(TrainingForbiddenError);
    });

    it("rejects non-member with 404 NotFound", async () => {
      await expect(
        service.createTemplate(STRANGER, ORG_A, {
          name: "Intento Extraño",
          sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
        })
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("rejects empty name or empty sessions list with 400 ValidationError", async () => {
      await expect(
        service.createTemplate(MANAGER_1, ORG_A, {
          name: "  ",
          sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
        })
      ).rejects.toThrow(TrainingValidationError);

      await expect(
        service.createTemplate(MANAGER_1, ORG_A, {
          name: "Sin sesiones",
          sessions: [],
        })
      ).rejects.toThrow(TrainingValidationError);
    });
  });

  describe("updateTemplate", () => {
    it("allows manager to update name and sessions and notifies other managers", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Old Name",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const updated = await service.updateTemplate(MANAGER_1, ORG_A, template.id, {
        name: "New Name",
        sessions: [
          { sessionType: "cuestas", dayOffset: 2 },
          { sessionType: "fartlek", dayOffset: 4 },
        ],
      });

      expect(updated.name).toBe("New Name");
      expect(updated.sessions).toHaveLength(2);
      expect(updated.sessions[0].sessionType).toBe("cuestas");
      expect(updated.sessions[0].position).toBe(0);
      expect(updated.sessions[1].sessionType).toBe("fartlek");
      expect(updated.sessions[1].position).toBe(1);

      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].tx).toBe(IN_MEMORY_TX_TOKEN);
      expect(notifiedCalls[0].input).toEqual({
        userId: MANAGER_2,
        type: TRAINING_TEMPLATE_UPDATED,
        payload: {
          orgId: ORG_A,
          templateId: template.id,
        },
      });
    });

    it("allows a different manager of the same club to update a template created by another manager", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Created by Manager 1",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const updated = await service.updateTemplate(MANAGER_2, ORG_A, template.id, {
        name: "Edited by Manager 2",
      });

      expect(updated.name).toBe("Edited by Manager 2");
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].input).toEqual({
        userId: MANAGER_1,
        type: TRAINING_TEMPLATE_UPDATED,
        payload: {
          orgId: ORG_A,
          templateId: template.id,
        },
      });
    });

    it("rejects athlete with 403 Forbidden", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Old Name",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        service.updateTemplate(ATHLETE_1, ORG_A, template.id, { name: "Hack" })
      ).rejects.toThrow(TrainingForbiddenError);
    });
  });

  describe("deleteTemplate", () => {
    it("allows manager to delete template and notifies other managers", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "To Delete",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await service.deleteTemplate(MANAGER_1, ORG_A, template.id);

      expect(await repo.findById(template.id)).toBeNull();

      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].tx).toBe(IN_MEMORY_TX_TOKEN);
      expect(notifiedCalls[0].input).toEqual({
        userId: MANAGER_2,
        type: TRAINING_TEMPLATE_DELETED,
        payload: {
          orgId: ORG_A,
          templateId: template.id,
        },
      });
    });

    it("allows a different manager of the same club to delete a template created by another manager", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Created by Manager 1",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await service.deleteTemplate(MANAGER_2, ORG_A, template.id);

      expect(await repo.findById(template.id)).toBeNull();
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].input).toEqual({
        userId: MANAGER_1,
        type: TRAINING_TEMPLATE_DELETED,
        payload: {
          orgId: ORG_A,
          templateId: template.id,
        },
      });
    });

    it("rejects athlete with 403 Forbidden", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Template",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        service.deleteTemplate(ATHLETE_1, ORG_A, template.id)
      ).rejects.toThrow(TrainingForbiddenError);
    });
  });

  describe("assignTemplateToGroup", () => {
    it("allows manager to assign template to group and notifies group athletes with IDs only", async () => {
      const template = await repo.create({
        orgId: ORG_A,
        name: "Base 10K",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 7000 }],
      });
      notifiedCalls = [];

      const created = await service.assignTemplateToGroup(MANAGER_1, ORG_A, {
        templateId: template.id,
        groupId: GROUP_1,
        startDate: "2026-06-01",
      });

      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        orgId: ORG_A,
        origin: "template",
        groupId: GROUP_1,
        athleteId: null,
        sourceTemplateId: template.id,
      });

      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].tx).toBe(IN_MEMORY_TX_TOKEN);
      expect(notifiedCalls[0].input).toEqual({
        userId: ATHLETE_1,
        type: TRAINING_TEMPLATE_ASSIGNED,
        payload: {
          orgId: ORG_A,
          templateId: template.id,
          groupId: GROUP_1,
        },
      });
    });

    it("sends zero notifications when group is empty and rolls back when notifier throws", async () => {
      const EMPTY_GROUP = "13400000-0000-4000-8000-000000000042";
      repo.addGroup(ORG_A, EMPTY_GROUP);

      const template = await repo.create({
        orgId: ORG_A,
        name: "Empty Group Plan",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });
      notifiedCalls = [];

      const created = await service.assignTemplateToGroup(MANAGER_1, ORG_A, {
        templateId: template.id,
        groupId: EMPTY_GROUP,
        startDate: "2026-06-01",
      });

      expect(created).toHaveLength(1);
      expect(notifiedCalls).toHaveLength(0);

      const failingService = new TrainingService(repo, async () => {
        throw new Error("Notification service down");
      });

      await expect(
        failingService.assignTemplateToGroup(MANAGER_1, ORG_A, {
          templateId: template.id,
          groupId: GROUP_1,
          startDate: "2026-06-01",
        })
      ).rejects.toThrow("Notification service down");

      expect(await repo.listForAthlete(ORG_A, ATHLETE_1)).toHaveLength(0);
    });

    it("rejects athlete with 403, non-member or cross-org with 404, and invalid startDate with 400", async () => {
      const OTHER_GROUP = "13400000-0000-4000-8000-000000000043";
      repo.addGroup(ORG_OTHER, OTHER_GROUP);

      const template = await repo.create({
        orgId: ORG_A,
        name: "Auth & Validation Plan",
        createdBy: MANAGER_1,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });
      const otherTemplate = await repo.create({
        orgId: ORG_OTHER,
        name: "Other Club Plan",
        createdBy: STRANGER,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        service.assignTemplateToGroup(ATHLETE_1, ORG_A, {
          templateId: template.id,
          groupId: GROUP_1,
          startDate: "2026-06-01",
        })
      ).rejects.toThrow(TrainingForbiddenError);

      await expect(
        service.assignTemplateToGroup(STRANGER, ORG_A, {
          templateId: template.id,
          groupId: GROUP_1,
          startDate: "2026-06-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.assignTemplateToGroup(MANAGER_1, ORG_A, {
          templateId: template.id,
          groupId: OTHER_GROUP,
          startDate: "2026-06-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.assignTemplateToGroup(MANAGER_1, ORG_A, {
          templateId: otherTemplate.id,
          groupId: GROUP_1,
          startDate: "2026-06-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.assignTemplateToGroup(MANAGER_1, ORG_A, {
          templateId: template.id,
          groupId: GROUP_1,
          startDate: "2026-02-30",
        })
      ).rejects.toThrow(TrainingValidationError);
    });
  });

  describe("getAthleteSchedule", () => {
    it("returns the athlete's own chronological schedule with substitution and allows a manager to view it", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-09-01T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const customizedSession = repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "rodaje",
        targetDistanceM: 5000,
        scheduledAt: new Date("2026-09-01T09:00:00.000Z"),
        athleteId: ATHLETE_1,
        customizesSessionId: groupSession.id,
      });
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-09-02T08:00:00.000Z"),
        athleteId: ATHLETE_1,
      });

      const ownSchedule = await service.getAthleteSchedule(ATHLETE_1, ORG_A);
      expect(ownSchedule.map((s) => s.id)).toEqual([
        customizedSession.id,
        freeSession.id,
      ]);

      const managerView = await service.getAthleteSchedule(
        MANAGER_1,
        ORG_A,
        ATHLETE_1
      );
      expect(managerView.map((s) => s.id)).toEqual([
        customizedSession.id,
        freeSession.id,
      ]);
    });

    it("rejects non-members, cross-athlete access, and non-athlete targets with 404", async () => {
      const ATHLETE_2 = "13400000-0000-4000-8000-000000000022";
      repo.addMember(ORG_A, ATHLETE_2, "athlete");

      await expect(
        service.getAthleteSchedule(ATHLETE_1, ORG_A, ATHLETE_2)
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.getAthleteSchedule(ATHLETE_1, ORG_A, "")
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.getAthleteSchedule(STRANGER, ORG_A)
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.getAthleteSchedule(MANAGER_1, ORG_A, STRANGER)
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.getAthleteSchedule(MANAGER_1, ORG_A, MANAGER_2)
      ).rejects.toThrow(TrainingNotFoundError);
    });
  });

  describe("listClubSessions", () => {
    it("allows a manager to list template, customized, and free sessions of their club only", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-09-10T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const customizedSession = repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-09-11T08:00:00.000Z"),
        athleteId: ATHLETE_1,
      });
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-09-12T08:00:00.000Z"),
        athleteId: ATHLETE_1,
      });
      repo.seedSession({
        orgId: ORG_OTHER,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-09-10T07:00:00.000Z"),
        athleteId: STRANGER,
      });

      const sessions = await service.listClubSessions(MANAGER_1, ORG_A);
      expect(sessions.map((s) => s.id)).toEqual([
        groupSession.id,
        customizedSession.id,
        freeSession.id,
      ]);
    });

    it("rejects athlete with 403 Forbidden and non-member with 404 NotFound", async () => {
      await expect(
        service.listClubSessions(ATHLETE_1, ORG_A)
      ).rejects.toThrow(TrainingForbiddenError);

      await expect(
        service.listClubSessions(STRANGER, ORG_A)
      ).rejects.toThrow(TrainingNotFoundError);
    });
  });

  describe("createCustomizedSession, updateManagerSession, and deleteManagerSession", () => {
    const ATHLETE_2 = "13400000-0000-4000-8000-000000000022";

    it("notifies target athlete on Customized Session CRUD with IDs only and notifies non-substituted group athletes on group session update/delete", async () => {
      repo.addMember(ORG_A, ATHLETE_2, "athlete");
      repo.addAthleteToGroup(ATHLETE_2, GROUP_1);

      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        scheduledAt: new Date("2026-10-01T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      const created = await service.createCustomizedSession(MANAGER_1, ORG_A, {
        athleteId: ATHLETE_1,
        customizesSessionId: groupSession.id,
        sessionType: "rodaje",
        scheduledAt: "2026-10-01",
        targetDistanceM: 6000,
      });
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].tx).toBe(IN_MEMORY_TX_TOKEN);
      expect(notifiedCalls[0].input).toEqual({
        userId: ATHLETE_1,
        type: CUSTOMIZED_SESSION_CREATED,
        payload: {
          orgId: ORG_A,
          sessionId: created.id,
          athleteId: ATHLETE_1,
        },
      });

      // Updating groupSession notifies only ATHLETE_2 (ATHLETE_1 has a substitution)
      notifiedCalls = [];
      const updatedGroup = await service.updateManagerSession(
        MANAGER_1,
        ORG_A,
        groupSession.id,
        { sessionType: "intervalos", targetDistanceM: 12000 }
      );
      expect(updatedGroup.sessionType).toBe("intervalos");
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].input).toEqual({
        userId: ATHLETE_2,
        type: TRAINING_SESSION_UPDATED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          groupId: GROUP_1,
        },
      });

      // Deleting groupSession also notifies only ATHLETE_2
      notifiedCalls = [];
      await service.deleteManagerSession(MANAGER_1, ORG_A, groupSession.id);
      expect(notifiedCalls).toHaveLength(1);
      expect(notifiedCalls[0].input).toEqual({
        userId: ATHLETE_2,
        type: TRAINING_SESSION_DELETED,
        payload: {
          orgId: ORG_A,
          sessionId: groupSession.id,
          groupId: GROUP_1,
        },
      });

      // Updating and deleting the Customized Session notifies ATHLETE_1
      notifiedCalls = [];
      await service.updateManagerSession(MANAGER_1, ORG_A, created.id, {
        targetDistanceM: 7000,
      });
      await service.deleteManagerSession(MANAGER_1, ORG_A, created.id);
      expect(notifiedCalls.map((c) => c.input)).toEqual([
        {
          userId: ATHLETE_1,
          type: CUSTOMIZED_SESSION_UPDATED,
          payload: {
            orgId: ORG_A,
            sessionId: created.id,
            athleteId: ATHLETE_1,
          },
        },
        {
          userId: ATHLETE_1,
          type: CUSTOMIZED_SESSION_DELETED,
          payload: {
            orgId: ORG_A,
            sessionId: created.id,
            athleteId: ATHLETE_1,
          },
        },
      ]);
      for (const call of notifiedCalls) {
        expect(
          Object.keys(call.input.payload).every((key) => key.endsWith("Id"))
        ).toBe(true);
      }
    });

    it("emits zero notifications when deleting an orphan template session whose group was deleted", async () => {
      const orphanSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-10-05T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      repo.deleteGroup(GROUP_1);

      await service.deleteManagerSession(MANAGER_1, ORG_A, orphanSession.id);
      expect(notifiedCalls).toHaveLength(0);
    });

    it("enforces role permissions (403 athlete, 404 outsider, 403 manager on free session) and validation/conflict errors", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-10T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const freeSession = repo.seedSession({
        orgId: ORG_A,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-10-11T08:00:00.000Z"),
        athleteId: ATHLETE_1,
      });

      await expect(
        service.createCustomizedSession(ATHLETE_1, ORG_A, {
          athleteId: ATHLETE_1,
          sessionType: "rodaje",
          scheduledAt: "2026-10-12",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.updateManagerSession(ATHLETE_1, ORG_A, groupSession.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteManagerSession(ATHLETE_1, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingForbiddenError);

      await expect(
        service.createCustomizedSession(STRANGER, ORG_A, {
          athleteId: ATHLETE_1,
          sessionType: "rodaje",
          scheduledAt: "2026-10-12",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.updateManagerSession(STRANGER, ORG_A, groupSession.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.deleteManagerSession(STRANGER, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);

      // Manager cannot edit/delete Free Session (403)
      await expect(
        service.updateManagerSession(MANAGER_1, ORG_A, freeSession.id, {
          sessionType: "rodaje",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteManagerSession(MANAGER_1, ORG_A, freeSession.id)
      ).rejects.toThrow(TrainingForbiddenError);

      // Inconsistent metrics fail validation (400) on create and partial update
      await expect(
        service.createCustomizedSession(MANAGER_1, ORG_A, {
          athleteId: ATHLETE_1,
          sessionType: "rodaje",
          scheduledAt: "2026-10-12",
          targetDistanceM: 12000,
          targetPaceSPerKm: 300,
          targetDurationS: 3000,
        })
      ).rejects.toThrow(TrainingValidationError);

      const metricSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetPaceSPerKm: 300,
        targetDurationS: 3000,
        scheduledAt: new Date("2026-10-13T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await expect(
        service.updateManagerSession(MANAGER_1, ORG_A, metricSession.id, {
          targetDistanceM: 12000,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Session linked to an active Event fails delete with 409 SESSION_LINKED_TO_EVENT
      repo.seedLinkedEvent(metricSession.id, null);
      await expect(
        service.deleteManagerSession(MANAGER_1, ORG_A, metricSession.id)
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TrainingConflictError &&
          err.code === SESSION_LINKED_TO_EVENT
      );

      // Empty update fails validation (400)
      await expect(
        service.updateManagerSession(MANAGER_1, ORG_A, groupSession.id, {})
      ).rejects.toThrow(TrainingValidationError);

      // Logged session returns 409 SESSION_ALREADY_LOGGED
      repo.seedSessionLog(groupSession.id, ATHLETE_1);
      await expect(
        service.updateManagerSession(MANAGER_1, ORG_A, groupSession.id, {
          sessionType: "cuestas",
        })
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TrainingConflictError &&
          err.code === SESSION_ALREADY_LOGGED
      );
    });
  });

  describe("createFreeSession, updateFreeSession, and deleteFreeSession", () => {
    const ATHLETE_2 = "13900000-0000-4000-8000-000000000022";

    it("allows an active club athlete to create, update, and delete their own Free Sessions (including logged ones) without emitting notifications", async () => {
      const created = await service.createFreeSession(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-01",
        targetDistanceM: 10000,
        targetPaceSPerKm: 360,
        targetDurationS: 3600,
      });

      expect(created).toMatchObject({
        orgId: ORG_A,
        origin: "free",
        sessionType: "rodaje",
        athleteId: ATHLETE_1,
        groupId: null,
        sourceTemplateId: null,
        customizesSessionId: null,
        targetDistanceM: 10000,
        targetPaceSPerKm: 360,
        targetDurationS: 3600,
      });

      const updated = await service.updateFreeSession(
        ATHLETE_1,
        ORG_A,
        created.id,
        {
          sessionType: "fartlek",
          targetPaceSPerKm: null,
        }
      );
      expect(updated.sessionType).toBe("fartlek");
      expect(updated.targetDistanceM).toBe(10000);
      expect(updated.targetDurationS).toBe(3600);
      expect(updated.targetPaceSPerKm).toBeNull();

      // Deleting an unlogged Free Session emits zero notifications
      const unloggedFree = await service.createFreeSession(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-02",
      });
      await service.deleteFreeSession(ATHLETE_1, ORG_A, unloggedFree.id);
      expect(notifiedCalls).toHaveLength(0);

      // Still editable and deletable after logging metrics; deleting a logged Free Session emits SESSION_LOG_DELETED to Managers (#143)
      repo.seedSessionLog(created.id, ATHLETE_1);
      const seededLog = repo.getSessionLog(created.id, ATHLETE_1);
      await service.deleteFreeSession(ATHLETE_1, ORG_A, created.id);
      expect(await service.getAthleteSchedule(ATHLETE_1, ORG_A)).toEqual([]);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_DELETED],
        [MANAGER_2, SESSION_LOG_DELETED],
      ]);
      expect(notifiedCalls[0].input.payload).toEqual({
        orgId: ORG_A,
        sessionId: created.id,
        sessionLogId: seededLog!.id,
        athleteId: ATHLETE_1,
      });
    });

    it("enforces permissions (#2): 403 for club manager or athlete writing template/customized, 404 for another athlete or user without club", async () => {
      repo.addMember(ORG_A, ATHLETE_2, "athlete");

      const ownFree = await service.createFreeSession(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-02",
      });
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-11-03T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const customizedSession = repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-11-04T08:00:00.000Z"),
        athleteId: ATHLETE_1,
      });

      // Manager receives 403 Forbidden on create/update/delete of Free Sessions
      await expect(
        service.createFreeSession(MANAGER_1, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-11-05",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.updateFreeSession(MANAGER_1, ORG_A, ownFree.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteFreeSession(MANAGER_1, ORG_A, ownFree.id)
      ).rejects.toThrow(TrainingForbiddenError);

      // User without club membership receives 404 NotFound
      await expect(
        service.createFreeSession(STRANGER, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-11-05",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.updateFreeSession(STRANGER, ORG_A, ownFree.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.deleteFreeSession(STRANGER, ORG_A, ownFree.id)
      ).rejects.toThrow(TrainingNotFoundError);

      // Another athlete in the same club receives 404 NotFound
      await expect(
        service.updateFreeSession(ATHLETE_2, ORG_A, ownFree.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.deleteFreeSession(ATHLETE_2, ORG_A, ownFree.id)
      ).rejects.toThrow(TrainingNotFoundError);

      // Athlete trying to write visible template or customized session receives 403 Forbidden
      await expect(
        service.updateFreeSession(ATHLETE_1, ORG_A, groupSession.id, {
          sessionType: "fartlek",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteFreeSession(ATHLETE_1, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.updateFreeSession(ATHLETE_1, ORG_A, customizedSession.id, {
          sessionType: "fartlek",
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteFreeSession(ATHLETE_1, ORG_A, customizedSession.id)
      ).rejects.toThrow(TrainingForbiddenError);
    });

    it("rejects invalid payloads, inconsistent metrics, empty updates, and disallowed fields with TrainingValidationError", async () => {
      const created = await service.createFreeSession(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-11-10",
        targetDistanceM: 10000,
        targetPaceSPerKm: 300,
        targetDurationS: 3000,
      });

      await expect(
        service.createFreeSession(ATHLETE_1, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-11-11",
          targetDistanceM: 10000,
          targetPaceSPerKm: 300,
          targetDurationS: 5000,
        })
      ).rejects.toThrow(TrainingValidationError);

      await expect(
        service.createFreeSession(ATHLETE_1, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-11-11",
          athleteId: ATHLETE_1,
        })
      ).rejects.toThrow(TrainingValidationError);

      await expect(
        service.updateFreeSession(ATHLETE_1, ORG_A, created.id, {})
      ).rejects.toThrow(TrainingValidationError);

      await expect(
        service.updateFreeSession(ATHLETE_1, ORG_A, created.id, {
          targetDistanceM: 12000,
        })
      ).rejects.toThrow(TrainingValidationError);
    });
  });

  describe("SessionLog CRUD and one-step Free Session with Log (#142)", () => {
    const ATHLETE_2 = "13400000-0000-4000-8000-000000000022";

    beforeEach(() => {
      repo.addMember(ORG_A, ATHLETE_2, "athlete");
    });

    it("enforces role permissions: Manager gets 403, non-member/ex-member gets 404, other Athlete gets 404", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-01T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // Manager -> 403 Forbidden on all SessionLog write operations
      await expect(
        service.createSessionLog(MANAGER_1, ORG_A, groupSession.id, {
          completed: true,
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.updateSessionLog(MANAGER_1, ORG_A, groupSession.id, {
          distanceM: 5000,
        })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.deleteSessionLog(MANAGER_1, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        service.createFreeSessionWithLog(MANAGER_1, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-12-01",
          completed: true,
        })
      ).rejects.toThrow(TrainingForbiddenError);

      // Non-member -> 404 NotFound on all SessionLog write operations
      await expect(
        service.createSessionLog(STRANGER, ORG_A, groupSession.id, {
          completed: true,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.updateSessionLog(STRANGER, ORG_A, groupSession.id, {
          distanceM: 5000,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.deleteSessionLog(STRANGER, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.createFreeSessionWithLog(STRANGER, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-12-01",
          completed: true,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      // Athlete who does not belong to GROUP_1 -> 404 NotFound
      await expect(
        service.createSessionLog(ATHLETE_2, ORG_A, groupSession.id, {
          completed: true,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      // Ex-member who leaves the club cannot write or edit their historical log (#2)
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        distanceM: 8000,
      });
      repo.removeMember(ORG_A, ATHLETE_1);
      await expect(
        service.updateSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          distanceM: 9000,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("enforces incomplete-session RPE rule (#142 review note) and health consent across CRUD and one-step Free Session", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-02T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // Review note from #273 on #142: incomplete session cannot save RPE
      await expect(
        service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: false,
          rpe: 6,
        })
      ).rejects.toThrow(TrainingValidationError);

      await expect(
        service.createFreeSessionWithLog(ATHLETE_1, ORG_A, {
          sessionType: "rodaje",
          scheduledAt: "2026-12-02",
          completed: false,
          rpe: 4,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Without health consent: RPE and cardiac metrics fail with HEALTH_CONSENT_REQUIRED
      const healthErr = await service
        .createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: true,
          rpe: 7,
          distanceM: 10000,
        })
        .catch((e: unknown) => e);
      expect(healthErr).toBeInstanceOf(HealthConsentRequiredError);
      expect((healthErr as HealthConsentRequiredError).code).toBe(
        HEALTH_CONSENT_REQUIRED
      );

      // Without health consent: non-health metrics succeed
      const created = await service.createSessionLog(
        ATHLETE_1.toUpperCase(),
        ORG_A.toUpperCase(),
        groupSession.id.toUpperCase(),
        {
          completed: true,
          rpe: null,
          distanceM: 10000,
          durationS: 3000,
        }
      );
      expect(created.log.rpe).toBeNull();
      expect(created.log.distanceM).toBe(10000);

      // Duplicate create -> 409 SESSION_LOG_ALREADY_EXISTS
      const dupErr = await service
        .createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: true,
        })
        .catch((e: unknown) => e);
      expect(dupErr).toBeInstanceOf(TrainingConflictError);
      expect((dupErr as TrainingConflictError).code).toBe(
        SESSION_LOG_ALREADY_EXISTS
      );

      // Inline grantHealthConsent on update succeeds and allows RPE + cardiac metrics
      const updated = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          rpe: 8,
          extra: { avg_heart_rate_bpm: 158, max_heart_rate_bpm: 184 },
          grantHealthConsent: true,
        }
      );
      expect(updated.log.rpe).toBe(8);
      expect(updated.log.extra).toEqual({
        avg_heart_rate_bpm: 158,
        max_heart_rate_bpm: 184,
      });

      // Merged validation on update: switching completed to false without clearing rpe fails
      await expect(
        service.updateSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: false,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Delete own log succeeds
      await service.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id);
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)).toBeNull();

      // One-step Free Session + SessionLog succeeds with active health consent
      const freeWithLog = await service.createFreeSessionWithLog(
        ATHLETE_1,
        ORG_A,
        {
          sessionType: "fartlek",
          scheduledAt: "2026-12-03",
          targetDistanceM: 8000,
          completed: true,
          rpe: 7,
          distanceM: 8200,
          durationS: 2460,
        }
      );
      expect(freeWithLog.session.origin).toBe("free");
      expect(freeWithLog.log.sessionId).toBe(freeWithLog.session.id);
      expect(freeWithLog.log.rpe).toBe(7);

      // Substituted group session -> SESSION_SUBSTITUTED
      const subGroupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-12-04T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      repo.seedSession({
        orgId: ORG_A,
        origin: "customized",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-04T08:00:00.000Z"),
        athleteId: ATHLETE_1,
        customizesSessionId: subGroupSession.id,
      });
      const subErr = await service
        .createSessionLog(ATHLETE_1, ORG_A, subGroupSession.id, {
          completed: true,
        })
        .catch((e: unknown) => e);
      expect(subErr).toBeInstanceOf(TrainingConflictError);
      expect((subErr as TrainingConflictError).code).toBe(SESSION_SUBSTITUTED);
    });
  });

  describe("SessionLog protected reads, AuditLog, Volume Alert, and notifications (#143)", () => {
    const ATHLETE_2 = "13400000-0000-4000-8000-000000000022";
    const ADMIN_OUTSIDER = "13400000-0000-4000-8000-000000000091";

    beforeEach(() => {
      repo.addMember(ORG_A, ATHLETE_2, "athlete");
      repo.addAthleteToGroup(ATHLETE_2, GROUP_1);
      repo.setHealthConsent(ATHLETE_1, new Date("2026-11-01T00:00:00.000Z"));
      repo.setHealthConsent(ATHLETE_2, new Date("2026-11-01T00:00:00.000Z"));
    });

    async function seedAuditFixture() {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-10T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const freeWithRpe = await service.createFreeSessionWithLog(
        ATHLETE_1,
        ORG_A,
        {
          sessionType: "rodaje",
          scheduledAt: "2026-12-11",
          completed: true,
          rpe: 8,
          distanceM: 10000,
        }
      );
      const freeWithCardiacOnly = await service.createFreeSessionWithLog(
        ATHLETE_1,
        ORG_A,
        {
          sessionType: "fartlek",
          scheduledAt: "2026-12-12",
          completed: true,
          rpe: null,
          distanceM: 8000,
          extra: { avg_heart_rate_bpm: 154 },
        }
      );
      const groupNoHealth = await service.createSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          completed: true,
          rpe: null,
          distanceM: 6000,
        }
      );
      const peerWithRpe = await service.createSessionLog(
        ATHLETE_2,
        ORG_A,
        groupSession.id,
        {
          completed: true,
          rpe: 9,
          distanceM: 6000,
        }
      );
      auditBatches.length = 0;
      return {
        groupSession,
        freeWithRpe,
        freeWithCardiacOnly,
        groupNoHealth,
        peerWithRpe,
      };
    }

    it("never writes AuditLog when an Athlete reads own logs across single, session, athlete, and history queries", async () => {
      const { groupSession, freeWithRpe, groupNoHealth } =
        await seedAuditFixture();

      const ownSingle = await service.getSessionLog(
        ATHLETE_1,
        ORG_A,
        freeWithRpe.session.id
      );
      expect(ownSingle?.rpe).toBe(8);

      const ownForSession = await service.listSessionLogsForSession(
        ATHLETE_1,
        ORG_A,
        groupSession.id
      );
      expect(ownForSession.map((l) => l.id)).toEqual([groupNoHealth.log.id]);

      const ownList = await service.listAthleteSessionLogs(ATHLETE_1, ORG_A);
      expect(ownList).toHaveLength(3);

      const ownHistory = await service.listOwnSessionLogs(ATHLETE_1, ORG_A);
      expect(ownHistory).toHaveLength(3);
      expect(auditBatches).toHaveLength(0);
    });

    it("writes AuditLog in the same tx when a Manager reads a single log with RPE or cardiac metrics, and skips non-health logs", async () => {
      const {
        groupSession,
        freeWithRpe,
        freeWithCardiacOnly,
        groupNoHealth,
      } = await seedAuditFixture();

      // Single log with RPE -> 1 batch with 1 entry, no RPE value
      const mgrReadRpe = await service.getSessionLog(
        MANAGER_1,
        ORG_A,
        freeWithRpe.session.id
      );
      expect(mgrReadRpe?.id).toBe(freeWithRpe.log.id);
      expect(auditBatches).toHaveLength(1);
      expect(auditBatches[0]).toEqual({
        tx: IN_MEMORY_TX_TOKEN,
        entries: [
          {
            actorId: MANAGER_1,
            actorRole: "manager",
            subjectId: ATHLETE_1,
            action: "read",
            resource: "session_log",
            resourceId: freeWithRpe.log.id,
          },
        ],
      });
      expect(JSON.stringify(auditBatches[0].entries)).not.toContain("rpe");

      // Single log with cardiac metrics only (rpe === null) -> 1 AuditLog entry
      auditBatches.length = 0;
      const mgrReadCardiac = await service.getSessionLog(
        MANAGER_1,
        ORG_A,
        freeWithCardiacOnly.session.id
      );
      expect(mgrReadCardiac?.id).toBe(freeWithCardiacOnly.log.id);
      expect(auditBatches).toHaveLength(1);
      expect(auditBatches[0].entries.map((e) => e.resourceId)).toEqual([
        freeWithCardiacOnly.log.id,
      ]);

      // Single log without health data -> 0 recordAudits calls
      auditBatches.length = 0;
      const mgrReadNoHealth = await service.getSessionLog(
        MANAGER_1,
        ORG_A,
        groupSession.id,
        ATHLETE_1
      );
      expect(mgrReadNoHealth?.id).toBe(groupNoHealth.log.id);
      expect(auditBatches).toHaveLength(0);
    });

    it("batches multiple health-bearing logs into a single recordAudits call on Manager list reads", async () => {
      const { groupSession, freeWithRpe, freeWithCardiacOnly, peerWithRpe } =
        await seedAuditFixture();

      // Listing groupSession (1 without health, 1 with RPE) -> 1 batch with 1 entry
      const sessionLogs = await service.listSessionLogsForSession(
        MANAGER_1,
        ORG_A,
        groupSession.id
      );
      expect(sessionLogs).toHaveLength(2);
      expect(auditBatches).toHaveLength(1);
      expect(auditBatches[0].entries).toEqual([
        {
          actorId: MANAGER_1,
          actorRole: "manager",
          subjectId: ATHLETE_2,
          action: "read",
          resource: "session_log",
          resourceId: peerWithRpe.log.id,
        },
      ]);

      // Listing ATHLETE_1 logs (2 with health, 1 without) -> 1 single batch call with 2 entries
      auditBatches.length = 0;
      const athleteLogs = await service.listAthleteSessionLogs(
        MANAGER_1,
        ORG_A,
        ATHLETE_1
      );
      expect(athleteLogs).toHaveLength(3);
      expect(auditBatches).toHaveLength(1);
      expect(auditBatches[0].entries.map((e) => e.resourceId).sort()).toEqual(
        [freeWithRpe.log.id, freeWithCardiacOnly.log.id].sort()
      );
    });

    it("validates missing athleteId on Manager reads and invalid limit arguments", async () => {
      const { groupSession } = await seedAuditFixture();

      await expect(
        service.getSessionLog(MANAGER_1, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingValidationError);
      await expect(
        service.listAthleteSessionLogs(MANAGER_1, ORG_A)
      ).rejects.toThrow(TrainingValidationError);
      await expect(
        service.listAthleteSessionLogs(MANAGER_1, ORG_A, ATHLETE_1, 0)
      ).rejects.toThrow(TrainingValidationError);
      await expect(
        service.listSessionLogsForSession(MANAGER_1, ORG_A, groupSession.id, 999)
      ).rejects.toThrow(TrainingValidationError);
      await expect(
        service.listOwnSessionLogs(ATHLETE_1, ORG_A, 1.5)
      ).rejects.toThrow(TrainingValidationError);
    });

    it("returns 404 for peer Athletes, Admins, and outsiders without writing AuditLog", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-14T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
        distanceM: 9000,
      });
      await service.createSessionLog(ATHLETE_2, ORG_A, groupSession.id, {
        completed: true,
        rpe: 6,
        distanceM: 9000,
      });

      await expect(
        service.getSessionLog(ATHLETE_1, ORG_A, groupSession.id, ATHLETE_2)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.listAthleteSessionLogs(ATHLETE_1, ORG_A, ATHLETE_2)
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        service.getSessionLog(ADMIN_OUTSIDER, ORG_A, groupSession.id, ATHLETE_1)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.getSessionLog(ADMIN_OUTSIDER, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.listSessionLogsForSession(ADMIN_OUTSIDER, ORG_A, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.listAthleteSessionLogs(ADMIN_OUTSIDER, ORG_A, ATHLETE_1)
      ).rejects.toThrow(TrainingNotFoundError);
      expect(auditBatches).toHaveLength(0);
    });

    it("allows ex-members to read own historical logs without AuditLog while revoking Manager access", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-14T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const ath1Log = await service.createSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { completed: true, rpe: 7, distanceM: 9000 }
      );
      const ath2Log = await service.createSessionLog(
        ATHLETE_2,
        ORG_A,
        groupSession.id,
        { completed: true, rpe: 6, distanceM: 9000 }
      );

      // ATHLETE_1 leaves the club (#2)
      repo.removeMember(ORG_A, ATHLETE_1);

      auditBatches.length = 0;
      const exOwn = await service.getSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id
      );
      expect(exOwn?.id).toBe(ath1Log.log.id);
      const exOwnDirect = await service.getOwnSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id
      );
      expect(exOwnDirect.id).toBe(ath1Log.log.id);
      const exHistory = await service.listOwnSessionLogs(ATHLETE_1);
      expect(exHistory.map((l) => l.id)).toEqual([ath1Log.log.id]);
      expect(auditBatches).toHaveLength(0);

      // Ex-member cannot read another athlete's log -> 404
      await expect(
        service.getSessionLog(ATHLETE_1, ORG_A, groupSession.id, ATHLETE_2)
      ).rejects.toThrow(TrainingNotFoundError);

      // Manager loses access to ex-member and writes 0 AuditLog for ex-member
      auditBatches.length = 0;
      await expect(
        service.getSessionLog(MANAGER_1, ORG_A, groupSession.id, ATHLETE_1)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        service.listAthleteSessionLogs(MANAGER_1, ORG_A, ATHLETE_1)
      ).rejects.toThrow(TrainingNotFoundError);
      expect(auditBatches).toHaveLength(0);

      const activeOnlyLogs = await service.listSessionLogsForSession(
        MANAGER_1,
        ORG_A,
        groupSession.id
      );
      expect(activeOnlyLogs.map((l) => l.id)).toEqual([ath2Log.log.id]);
      expect(auditBatches).toHaveLength(1);
      expect(auditBatches[0].entries.map((e) => e.subjectId)).toEqual([
        ATHLETE_2,
      ]);
    });

    it("fails closed when recordAudits throws or is not configured on Manager SessionLog reads", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-14T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_2, ORG_A, groupSession.id, {
        completed: true,
        rpe: 6,
        distanceM: 9000,
      });

      const failingAuditService = new TrainingService(repo, undefined, {
        calculateVolumeTrend: mockVolumeTrendCalculator,
        recordAudits: async () => {
          throw new Error("audit_write_failed");
        },
      });
      await expect(
        failingAuditService.getSessionLog(
          MANAGER_1,
          ORG_A,
          groupSession.id,
          ATHLETE_2
        )
      ).rejects.toThrow("audit_write_failed");

      const unconfiguredService = new TrainingService(repo);
      await expect(
        unconfiguredService.getSessionLog(
          MANAGER_1,
          ORG_A,
          groupSession.id,
          ATHLETE_2
        )
      ).rejects.toThrow(/recordAudits/);
    });

    it("triggers Volume Alert and notifies Managers and Athlete without RPE when createSessionLog crosses >10%", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // Previous week 18 000 m; before this 12 000 m log current week had 10 000 m (<= 10%), after has 22 000 m (> 10%)
      nextVolumeTrend = {
        currentWeekMeters: 22000,
        previousWeekMeters: 18000,
        deltaPercent: ((22000 - 18000) / 18000) * 100,
        volumeAlertTriggered: true,
      };
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;

      const created = await service.createSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          completed: true,
          rpe: 9,
          distanceM: 12000,
          durationS: 3600,
          performedAt: "2026-12-15T10:00:00.000Z",
        }
      );

      expect(volumeTrendCalls).toHaveLength(1);
      expect(volumeTrendCalls[0]).toEqual({
        athleteId: ATHLETE_1,
        date: new Date("2026-12-15T10:00:00.000Z"),
        orgId: ORG_A,
        tx: IN_MEMORY_TX_TOKEN,
      });
      expect(created.volumeAlertCrossed).toBe(true);
      expect(created.volumeTrend).toEqual(nextVolumeTrend);

      const expectedPayload = {
        orgId: ORG_A,
        sessionId: groupSession.id,
        sessionLogId: created.log.id,
        athleteId: ATHLETE_1,
      };
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_CREATED],
        [MANAGER_2, SESSION_LOG_CREATED],
        [ATHLETE_1, VOLUME_ALERT],
        [MANAGER_1, VOLUME_ALERT],
        [MANAGER_2, VOLUME_ALERT],
      ]);
      for (const call of notifiedCalls) {
        expect(call.tx).toBe(IN_MEMORY_TX_TOKEN);
        expect(call.input.payload).toEqual(expectedPayload);
        expect(Object.keys(call.input.payload).sort()).toEqual([
          "athleteId",
          "orgId",
          "sessionId",
          "sessionLogId",
        ]);
      }
    });

    it("does not re-trigger Volume Alert when createSessionLog adds distance to a week already >10%", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // Week already had 12 000 m vs 10 000 m (+20%) before adding 3 000 m (now 15 000 m)
      nextVolumeTrend = {
        currentWeekMeters: 15000,
        previousWeekMeters: 10000,
        deltaPercent: 50,
        volumeAlertTriggered: true,
      };
      notifiedCalls.length = 0;

      const created = await service.createSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          completed: true,
          rpe: 6,
          distanceM: 3000,
          performedAt: "2026-12-15T10:00:00.000Z",
        }
      );

      expect(created.volumeAlertCrossed).toBe(false);
      expect(created.volumeTrend).toEqual(nextVolumeTrend);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_CREATED],
        [MANAGER_2, SESSION_LOG_CREATED],
      ]);
    });

    it("does not trigger Volume Alert at exact +10%, skips incomplete updates, and triggers when flipping back to completed", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 8,
        distanceM: 10000,
        performedAt: "2026-12-15T10:00:00.000Z",
      });

      // Exact +10% on update -> no VOLUME_ALERT
      nextVolumeTrend = {
        currentWeekMeters: 11000,
        previousWeekMeters: 10000,
        deltaPercent: 10,
        volumeAlertTriggered: false,
      };
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;

      const updatedWithinLimit = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { distanceM: 11000 }
      );
      expect(volumeTrendCalls).toHaveLength(1);
      expect(updatedWithinLimit.volumeAlertCrossed).toBe(false);
      expect(updatedWithinLimit.volumeTrend?.deltaPercent).toBe(10);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
      ]);

      // Update to incomplete (keeping distanceM: 11000) -> skips calculateVolumeTrend
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;

      const updatedIncomplete = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          completed: false,
          rpe: null,
          extra: { incompletion_reason: "time_constraints" },
        }
      );
      expect(volumeTrendCalls).toHaveLength(0);
      expect(updatedIncomplete.volumeTrend).toBeNull();
      expect(updatedIncomplete.volumeAlertCrossed).toBe(false);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
      ]);

      // Flip completed back to true (0 -> 11 000 m added; total 15 000 vs 10 000, before was 4 000 <= 11 000) -> crosses >10%
      nextVolumeTrend = {
        currentWeekMeters: 15000,
        previousWeekMeters: 10000,
        deltaPercent: 50,
        volumeAlertTriggered: true,
      };
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;

      const reCompleted = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { completed: true, extra: null }
      );
      expect(volumeTrendCalls).toHaveLength(1);
      expect(reCompleted.volumeAlertCrossed).toBe(true);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
        [ATHLETE_1, VOLUME_ALERT],
        [MANAGER_1, VOLUME_ALERT],
        [MANAGER_2, VOLUME_ALERT],
      ]);
    });

    it("does not trigger Volume Alert or notify when updateSessionLog decreases distance or edits only RPE on an already >10% week", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
        distanceM: 15000,
        performedAt: "2026-12-15T10:00:00.000Z",
      });

      // Decreasing distance from 15 000 m -> 12 000 m (still > 10% vs 10 000 m) must NOT trigger alert
      nextVolumeTrend = {
        currentWeekMeters: 12000,
        previousWeekMeters: 10000,
        deltaPercent: 20,
        volumeAlertTriggered: true,
      };
      notifiedCalls.length = 0;

      const decreased = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { distanceM: 12000 }
      );
      expect(decreased.volumeAlertCrossed).toBe(false);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
      ]);

      // Editing only RPE on an already >10% week returns volumeAlertCrossed: false and emits SESSION_LOG_UPDATED only
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;
      const rpeOnlyEdit = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { rpe: 9 }
      );
      expect(volumeTrendCalls).toHaveLength(1);
      expect(rpeOnlyEdit.volumeAlertCrossed).toBe(false);
      expect(rpeOnlyEdit.volumeTrend).toEqual(nextVolumeTrend);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
      ]);
    });

    it("evaluates pre-update trend via beforeWrite when updateSessionLog changes performedAt across weeks", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 6,
        distanceM: 5000,
        performedAt: "2026-12-10T10:00:00.000Z",
      });

      // Case 1: Target week was NOT >10% before move, becomes >10% after move -> triggers Volume Alert
      vi.mocked(mockVolumeTrendCalculator)
        .mockResolvedValueOnce({
          currentWeekMeters: 12000,
          previousWeekMeters: 15000,
          deltaPercent: -20,
          volumeAlertTriggered: false,
        })
        .mockResolvedValueOnce({
          currentWeekMeters: 17000,
          previousWeekMeters: 10000,
          deltaPercent: 70,
          volumeAlertTriggered: true,
        });
      notifiedCalls.length = 0;

      const crossedOnMove = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { performedAt: "2026-12-16T10:00:00.000Z" }
      );
      expect(crossedOnMove.volumeAlertCrossed).toBe(true);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
        [ATHLETE_1, VOLUME_ALERT],
        [MANAGER_1, VOLUME_ALERT],
        [MANAGER_2, VOLUME_ALERT],
      ]);

      // Case 2: Target week was ALREADY >10% before move -> does NOT re-trigger Volume Alert
      vi.mocked(mockVolumeTrendCalculator)
        .mockResolvedValueOnce({
          currentWeekMeters: 12000,
          previousWeekMeters: 10000,
          deltaPercent: 20,
          volumeAlertTriggered: true,
        })
        .mockResolvedValueOnce({
          currentWeekMeters: 17000,
          previousWeekMeters: 10000,
          deltaPercent: 70,
          volumeAlertTriggered: true,
        });
      notifiedCalls.length = 0;

      const alreadyAlertedMove = await service.updateSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        { performedAt: "2026-12-23T10:00:00.000Z" }
      );
      expect(alreadyAlertedMove.volumeAlertCrossed).toBe(false);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_UPDATED],
        [MANAGER_2, SESSION_LOG_UPDATED],
      ]);
    });

    it("notifies Managers on deleteSessionLog without calling calculateVolumeTrend and triggers Volume Alert on createFreeSessionWithLog", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-15T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const created = await service.createSessionLog(
        ATHLETE_1,
        ORG_A,
        groupSession.id,
        {
          completed: true,
          rpe: 7,
          distanceM: 8000,
        }
      );

      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;
      await service.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id);
      expect(volumeTrendCalls).toHaveLength(0);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_DELETED],
        [MANAGER_2, SESSION_LOG_DELETED],
      ]);
      expect(notifiedCalls[0].input.payload).toEqual({
        orgId: ORG_A,
        sessionId: groupSession.id,
        sessionLogId: created.log.id,
        athleteId: ATHLETE_1,
      });

      // One-step Free Session + Log crossing >10%
      nextVolumeTrend = {
        currentWeekMeters: 15000,
        previousWeekMeters: 10000,
        deltaPercent: 50,
        volumeAlertTriggered: true,
      };
      notifiedCalls.length = 0;
      volumeTrendCalls.length = 0;

      const freeAlert = await service.createFreeSessionWithLog(
        ATHLETE_1,
        ORG_A,
        {
          sessionType: "rodaje",
          scheduledAt: "2026-12-16",
          completed: true,
          rpe: 8,
          distanceM: 15000,
        }
      );
      expect(volumeTrendCalls).toHaveLength(1);
      expect(freeAlert.volumeAlertCrossed).toBe(true);
      expect(notifiedCalls.map((c) => [c.input.userId, c.input.type])).toEqual([
        [MANAGER_1, SESSION_LOG_CREATED],
        [MANAGER_2, SESSION_LOG_CREATED],
        [ATHLETE_1, VOLUME_ALERT],
        [MANAGER_1, VOLUME_ALERT],
        [MANAGER_2, VOLUME_ALERT],
      ]);
      expect(notifiedCalls[0].input.payload).toEqual({
        orgId: ORG_A,
        sessionId: freeAlert.session.id,
        sessionLogId: freeAlert.log.id,
        athleteId: ATHLETE_1,
      });
    });

    it("fails closed when calculateVolumeTrend dependency is missing on volume-eligible writes", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      const unconfiguredService = new TrainingService(repo);
      await expect(
        unconfiguredService.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: true,
          distanceM: 5000,
        })
      ).rejects.toThrow(/calculateVolumeTrend/);
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)).toBeNull();
    });

    it("rolls back createSessionLog when calculateVolumeTrend throws", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      const failingTrendService = new TrainingService(repo, undefined, {
        calculateVolumeTrend: async () => {
          throw new Error("volume_trend_failed");
        },
        recordAudits: mockAuditor,
      });
      await expect(
        failingTrendService.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: true,
          distanceM: 10000,
        })
      ).rejects.toThrow("volume_trend_failed");
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)).toBeNull();
    });

    it("rolls back createFreeSessionWithLog, updateSessionLog, and deleteSessionLog when notifier throws", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      const failingNotifyService = new TrainingService(
        repo,
        async () => {
          throw new Error("notify_failed");
        },
        {
          calculateVolumeTrend: mockVolumeTrendCalculator,
          recordAudits: mockAuditor,
          publishEvent: mockPublisher,
        }
      );

      const beforeSessions = repo.copiedSessions.length;
      await expect(
        failingNotifyService.createFreeSessionWithLog(ATHLETE_1, ORG_A, {
          sessionType: "cuestas",
          scheduledAt: "2026-12-19",
          completed: true,
          distanceM: 5000,
        })
      ).rejects.toThrow("notify_failed");
      expect(repo.copiedSessions).toHaveLength(beforeSessions);

      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        distanceM: 5000,
      });
      await expect(
        failingNotifyService.updateSessionLog(
          ATHLETE_1,
          ORG_A,
          groupSession.id,
          { distanceM: 9000 }
        )
      ).rejects.toThrow("notify_failed");
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)?.distanceM).toBe(
        5000
      );

      await expect(
        failingNotifyService.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id)
      ).rejects.toThrow("notify_failed");
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)).not.toBeNull();
    });

    it("publishes analytics_updated with strictly ID-only payloads on create, update, free-with-log, and delete", async () => {
      repo.setHealthConsent(ATHLETE_1, new Date("2026-12-01T00:00:00.000Z"), 1);
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
        distanceM: 10000,
        durationS: 3000,
      });
      await service.updateSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        rpe: 8,
        distanceM: 12000,
      });
      const freeResult = await service.createFreeSessionWithLog(ATHLETE_1, ORG_A, {
        sessionType: "intervalos",
        scheduledAt: "2026-12-19",
        completed: true,
        rpe: 9,
        distanceM: 6000,
        durationS: 1800,
      });
      await service.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id);

      expect(publishedEvents).toHaveLength(4);
      const expectedSessions = [
        groupSession.id,
        groupSession.id,
        freeResult.session.id,
        groupSession.id,
      ];
      publishedEvents.forEach((event, index) => {
        expect(event.tx).toBe(IN_MEMORY_TX_TOKEN);
        expect(event.channel).toBe(ANALYTICS_UPDATED_CHANNEL);
        expect(Object.keys(event.payload).sort()).toEqual([
          "athleteId",
          "orgId",
          "sessionId",
        ]);
        expect(event.payload).toEqual({
          orgId: ORG_A,
          athleteId: ATHLETE_1,
          sessionId: expectedSessions[index],
        });
      });
    });

    it("publishes analytics_updated even when notifier is omitted and rolls back when publishEvent throws", async () => {
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      const publisherOnlyService = new TrainingService(repo, undefined, {
        calculateVolumeTrend: mockVolumeTrendCalculator,
        recordAudits: mockAuditor,
        publishEvent: mockPublisher,
      });

      await publisherOnlyService.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        distanceM: 5000,
      });
      await publisherOnlyService.deleteSessionLog(ATHLETE_1, ORG_A, groupSession.id);
      expect(publishedEvents).toHaveLength(2);
      expect(notifiedCalls).toHaveLength(0);

      const failingPublisherService = new TrainingService(repo, undefined, {
        calculateVolumeTrend: mockVolumeTrendCalculator,
        recordAudits: mockAuditor,
        publishEvent: async () => {
          throw new Error("publish_failed");
        },
      });
      await expect(
        failingPublisherService.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
          completed: true,
          distanceM: 5000,
        })
      ).rejects.toThrow("publish_failed");
      expect(repo.getSessionLog(groupSession.id, ATHLETE_1)).toBeNull();
    });

    it("publishes health_consent_updated alongside analytics_updated only when inline grantHealthConsent transitions consent", async () => {
      repo.setHealthConsent(ATHLETE_1, null);
      repo.setHealthConsent(ATHLETE_2, null);
      const groupSession = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-18T08:00:00.000Z"),
        groupId: GROUP_1,
      });

      // First inline consent via createSessionLog -> publishes both channels
      await service.createSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        completed: true,
        rpe: 7,
        distanceM: 10000,
        durationS: 3000,
        grantHealthConsent: true,
      });
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: { orgId: ORG_A, athleteId: ATHLETE_1, sessionId: groupSession.id },
        },
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: HEALTH_CONSENT_UPDATED_CHANNEL,
          payload: { athleteId: ATHLETE_1 },
        },
      ]);

      // Already consented -> updateSessionLog with grantHealthConsent emits only analytics_updated
      publishedEvents = [];
      await service.updateSessionLog(ATHLETE_1, ORG_A, groupSession.id, {
        rpe: 8,
        grantHealthConsent: true,
      });
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: { orgId: ORG_A, athleteId: ATHLETE_1, sessionId: groupSession.id },
        },
      ]);

      // Fresh athlete without consent -> updateSessionLog with grantHealthConsent emits both
      const groupSession2 = repo.seedSession({
        orgId: ORG_A,
        origin: "template",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-12-19T08:00:00.000Z"),
        groupId: GROUP_1,
      });
      await service.createSessionLog(ATHLETE_2, ORG_A, groupSession2.id, {
        completed: true,
        distanceM: 5000,
      });
      publishedEvents = [];
      await service.updateSessionLog(ATHLETE_2, ORG_A, groupSession2.id, {
        rpe: 6,
        grantHealthConsent: true,
      });
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: { orgId: ORG_A, athleteId: ATHLETE_2, sessionId: groupSession2.id },
        },
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: HEALTH_CONSENT_UPDATED_CHANNEL,
          payload: { athleteId: ATHLETE_2 },
        },
      ]);

      // Fresh athlete without consent -> createFreeSessionWithLog with grantHealthConsent emits both
      const ATHLETE_3 = "13400000-0000-4000-8000-000000000033";
      repo.addMember(ORG_A, ATHLETE_3, "athlete");
      publishedEvents = [];
      const freeWithConsent = await service.createFreeSessionWithLog(ATHLETE_3, ORG_A, {
        sessionType: "intervalos",
        scheduledAt: "2026-12-20",
        completed: true,
        rpe: 8,
        distanceM: 7000,
        durationS: 2100,
        grantHealthConsent: true,
      });
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: {
            orgId: ORG_A,
            athleteId: ATHLETE_3,
            sessionId: freeWithConsent.session.id,
          },
        },
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: HEALTH_CONSENT_UPDATED_CHANNEL,
          payload: { athleteId: ATHLETE_3 },
        },
      ]);
    });

    it("publishes analytics_updated on logged Free Session sessionType edit and cascaded delete, and stays silent for unlogged Free Sessions", async () => {
      // Unlogged Free Session: update and delete do not publish analytics_updated
      const unlogged = await service.createFreeSession(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-12-20",
        targetDistanceM: 5000,
      });
      await service.updateFreeSession(ATHLETE_1, ORG_A, unlogged.id, {
        sessionType: "intervalos",
      });
      await service.deleteFreeSession(ATHLETE_1, ORG_A, unlogged.id);
      expect(publishedEvents).toHaveLength(0);

      // Logged Free Session: updating target metrics without changing sessionType stays silent
      const logged = await service.createFreeSessionWithLog(ATHLETE_1, ORG_A, {
        sessionType: "rodaje",
        scheduledAt: "2026-12-21",
        targetDistanceM: 8000,
        completed: true,
        distanceM: 8000,
        durationS: 2400,
      });
      publishedEvents = [];

      await service.updateFreeSession(ATHLETE_1, ORG_A, logged.session.id, {
        targetDistanceM: 9000,
      });
      expect(publishedEvents).toHaveLength(0);

      // Changing sessionType on logged Free Session emits analytics_updated
      await service.updateFreeSession(ATHLETE_1, ORG_A, logged.session.id, {
        sessionType: "cuestas",
      });
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: {
            orgId: ORG_A,
            athleteId: ATHLETE_1,
            sessionId: logged.session.id,
          },
        },
      ]);

      // Cascaded deleteFreeSession on logged Free Session emits analytics_updated
      publishedEvents = [];
      await service.deleteFreeSession(ATHLETE_1, ORG_A, logged.session.id);
      expect(publishedEvents).toEqual([
        {
          tx: IN_MEMORY_TX_TOKEN,
          channel: ANALYTICS_UPDATED_CHANNEL,
          payload: {
            orgId: ORG_A,
            athleteId: ATHLETE_1,
            sessionId: logged.session.id,
          },
        },
      ]);
    });
  });
});
