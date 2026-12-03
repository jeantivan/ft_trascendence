// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  CURRENT_HEALTH_CONSENT_VERSION,
  PrismaUserRepository,
} from "@/lib/auth/user-repository";
import {
  PrismaTrainingRepository,
  toSessionData,
  toSessionLogData,
} from "@/lib/training/prisma-training-repository";
import { notify } from "@/lib/notifications/notify";
import {
  CUSTOMIZED_SESSION_ALREADY_EXISTS,
  HealthConsentRequiredError,
  SESSION_ALREADY_LOGGED,
  SESSION_LINKED_TO_EVENT,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
  TrainingConflictError,
  TrainingNotFoundError,
} from "@/lib/training/errors";
import { TrainingService } from "@/lib/training/training-service";
import {
  CUSTOMIZED_SESSION_CREATED,
  CUSTOMIZED_SESSION_DELETED,
  CUSTOMIZED_SESSION_UPDATED,
  TRAINING_SESSION_DELETED,
  TRAINING_SESSION_UPDATED,
  TRAINING_TEMPLATE_ASSIGNED,
  TRAINING_TEMPLATE_CREATED,
  TRAINING_TEMPLATE_DELETED,
  TRAINING_TEMPLATE_UPDATED,
} from "@/lib/training/types";
import { withLockHarness } from "../support/lock-harness";
import { runTrainingRepositoryContract } from "../support/training-repository-contract";

const PREFIX = "training-repo-db-";

describe("Integration: PrismaTrainingRepository", () => {
  const repo = new PrismaTrainingRepository(prisma);

  let orgId: string;
  let otherOrgId: string;
  let manager1Id: string;
  let manager2Id: string;
  let athleteId: string;
  let secondAthleteId: string;
  let groupId: string;
  let secondGroupId: string;
  let emptyGroupId: string;
  let otherOrgGroupId: string;

  beforeEach(async () => {
    const club = await prisma.organization.create({
      data: { name: `${PREFIX}Club`, timezone: "Europe/Madrid" },
    });
    orgId = club.id;

    const otherClub = await prisma.organization.create({
      data: { name: `${PREFIX}OtherClub`, timezone: "Europe/Madrid" },
    });
    otherOrgId = otherClub.id;

    const manager1 = await prisma.user.create({
      data: { email: `${PREFIX}mgr1@test.com`, nick: "Manager1" },
    });
    manager1Id = manager1.id;

    const manager2 = await prisma.user.create({
      data: { email: `${PREFIX}mgr2@test.com`, nick: "Manager2" },
    });
    manager2Id = manager2.id;

    const athlete = await prisma.user.create({
      data: { email: `${PREFIX}ath@test.com`, nick: "Athlete1" },
    });
    athleteId = athlete.id;

    const secondAthlete = await prisma.user.create({
      data: { email: `${PREFIX}ath-peer@test.com`, nick: "AthletePeer" },
    });
    secondAthleteId = secondAthlete.id;

    await prisma.membership.createMany({
      data: [
        { orgId, userId: manager1Id, role: "manager" },
        { orgId, userId: manager2Id, role: "manager" },
        { orgId, userId: athleteId, role: "athlete" },
        { orgId, userId: secondAthleteId, role: "athlete" },
      ],
    });

    const group = await prisma.group.create({
      data: { orgId, name: `${PREFIX}Group` },
    });
    groupId = group.id;

    const secondGroup = await prisma.group.create({
      data: { orgId, name: `${PREFIX}SecondGroup` },
    });
    secondGroupId = secondGroup.id;

    const emptyGroup = await prisma.group.create({
      data: { orgId, name: `${PREFIX}EmptyGroup` },
    });
    emptyGroupId = emptyGroup.id;

    const otherGroup = await prisma.group.create({
      data: { orgId: otherOrgId, name: `${PREFIX}OtherGroup` },
    });
    otherOrgGroupId = otherGroup.id;

    await prisma.groupMember.createMany({
      data: [
        { groupId, userId: athleteId },
        { groupId: secondGroupId, userId: athleteId },
        { groupId: secondGroupId, userId: secondAthleteId },
      ],
    });
  });

  afterEach(async () => {
    await prisma.auditLog.deleteMany({
      where: {
        actorId: { in: [manager1Id, manager2Id, athleteId, secondAthleteId] },
      },
    });
    await prisma.trainingSession.deleteMany({
      where: { orgId: { in: [orgId, otherOrgId] } },
    });
    await prisma.organization.deleteMany({
      where: { name: { startsWith: PREFIX } },
    });
    await prisma.user.deleteMany({
      where: { email: { startsWith: PREFIX } },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  runTrainingRepositoryContract("Prisma", () => ({
    repo,
    orgId,
    otherOrgId,
    manager1Id,
    manager2Id,
    athleteId,
    secondAthleteId,
    groupId,
    secondGroupId,
    emptyGroupId,
    otherOrgGroupId,
    seedTemplateAssignment: async (targetGroupId, templateId) => {
      await prisma.trainingSession.create({
        data: {
          orgId,
          groupId: targetGroupId,
          origin: "template",
          scheduledAt: new Date(),
          sessionType: "rodaje",
          sourceTemplateId: templateId,
        },
      });
    },
    seedSession: async (input) => {
      const row = await prisma.trainingSession.create({
        data: {
          orgId: input.orgId,
          origin: input.origin,
          sessionType: input.sessionType,
          scheduledAt: input.scheduledAt,
          groupId: input.groupId ?? null,
          athleteId: input.athleteId ?? null,
          sourceTemplateId: input.sourceTemplateId ?? null,
          customizesSessionId: input.customizesSessionId ?? null,
          targetDistanceM: input.targetDistanceM ?? null,
          targetDurationS: input.targetDurationS ?? null,
          targetPaceSPerKm: input.targetPaceSPerKm ?? null,
        },
      });
      return toSessionData(row);
    },
    seedSessionLog: async (sessionId, targetAthleteId) => {
      await prisma.sessionLog.create({
        data: {
          sessionId,
          athleteId: targetAthleteId,
          completed: true,
          performedAt: new Date("2026-07-11T10:00:00.000Z"),
        },
      });
    },
    seedLinkedEvent: async (targetOrgId, sessionId, cancelledAt = null) => {
      await prisma.event.create({
        data: {
          orgId: targetOrgId,
          title: `${PREFIX}LinkedEvent`,
          location: "Retiro",
          startsAt: new Date("2026-11-15T09:00:00.000Z"),
          sessionId,
          createdBy: manager1Id,
          cancelledAt,
        },
      });
    },
    removeMember: async (targetOrgId, userId) => {
      await prisma.groupMember.deleteMany({
        where: { userId, group: { orgId: targetOrgId } },
      });
      await prisma.membership.deleteMany({
        where: { orgId: targetOrgId, userId },
      });
    },
    setMemberRole: async (targetOrgId, userId, role) => {
      await prisma.membership.upsert({
        where: { userId_orgId: { userId, orgId: targetOrgId } },
        create: { orgId: targetOrgId, userId, role },
        update: { role },
      });
    },
    removeAthleteFromGroup: async (targetGroupId, targetAthleteId) => {
      await prisma.groupMember.deleteMany({
        where: { groupId: targetGroupId, userId: targetAthleteId },
      });
    },
    deleteGroup: async (targetGroupId) => {
      await prisma.group.delete({ where: { id: targetGroupId } });
    },
    setHealthConsent: async (
      userId,
      at,
      version = at ? CURRENT_HEALTH_CONSENT_VERSION : null
    ) => {
      await prisma.user.update({
        where: { id: userId },
        data: {
          healthConsentAt: at,
          healthConsentVersion: at === null ? null : version,
        },
      });
    },
    hasHealthConsent: async (userId) => {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { healthConsentAt: true, healthConsentVersion: true },
      });
      return (
        user !== null &&
        user.healthConsentAt !== null &&
        user.healthConsentVersion !== null
      );
    },
    countHealthConsentAudits: async (userId) =>
      prisma.auditLog.count({
        where: {
          actorId: userId,
          subjectId: userId,
          actorRole: null,
          action: "consent_given",
          resource: "health_consent",
          resourceId: null,
        },
      }),
    getSessionLog: async (sessionId, targetAthleteId) => {
      const row = await prisma.sessionLog.findUnique({
        where: {
          sessionId_athleteId: {
            sessionId,
            athleteId: targetAthleteId,
          },
        },
      });
      return row ? toSessionLogData(row) : null;
    },
  }));

  it("updates template name and replaces sessions in database transaction without altering existing TrainingSession copies", async () => {
    const created = await repo.create({
      orgId,
      name: "Original Name",
      createdBy: manager1Id,
      sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 6000 }],
    });

    const scheduledAt = new Date("2026-11-20T09:00:00.000Z");
    const copySession = await prisma.trainingSession.create({
      data: {
        orgId,
        groupId,
        origin: "template",
        scheduledAt,
        sessionType: "rodaje",
        targetDistanceM: 6000,
        sourceTemplateId: created.id,
      },
    });

    const updated = await repo.update(orgId, created.id, {
      name: "Updated Name",
      sessions: [
        { sessionType: "cuestas", dayOffset: 3, targetDistanceM: 10000 },
        { sessionType: "fartlek", dayOffset: 5 },
      ],
    });

    expect(updated.name).toBe("Updated Name");
    expect(updated.sessions).toHaveLength(2);
    expect(updated.sessions[0].sessionType).toBe("cuestas");
    expect(updated.sessions[0].position).toBe(0);
    expect(updated.sessions[1].sessionType).toBe("fartlek");
    expect(updated.sessions[1].position).toBe(1);

    // Verify previously copied TrainingSession is completely intact
    const copyAfterUpdate = await prisma.trainingSession.findUnique({
      where: { id: copySession.id },
    });
    expect(copyAfterUpdate).not.toBeNull();
    expect(copyAfterUpdate?.sessionType).toBe("rodaje");
    expect(copyAfterUpdate?.targetDistanceM).toBe(6000);
    expect(copyAfterUpdate?.sourceTemplateId).toBe(created.id);
  });

  it("returns null on malformed non-UUID templateId instead of throwing P2023", async () => {
    expect(await repo.findById("not-a-valid-uuid")).toBeNull();
  });

  it("deletes template and cascades sessions while setting sourceTemplateId to null on TrainingSession", async () => {
    const template = await repo.create({
      orgId,
      name: "To Be Deleted",
      createdBy: manager1Id,
      sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
    });

    const copySession = await prisma.trainingSession.create({
      data: {
        orgId,
        groupId,
        origin: "template",
        scheduledAt: new Date(),
        sessionType: "rodaje",
        sourceTemplateId: template.id,
      },
    });

    await repo.delete(orgId, template.id);

    expect(await repo.findById(template.id)).toBeNull();

    // Verify template_sessions were cascade deleted
    const dbSessions = await prisma.templateSession.findMany({
      where: { templateId: template.id },
    });
    expect(dbSessions).toHaveLength(0);

    // Verify TrainingSession remains intact with sourceTemplateId = null
    const updatedCopy = await prisma.trainingSession.findUnique({
      where: { id: copySession.id },
    });
    expect(updatedCopy).not.toBeNull();
    expect(updatedCopy?.sourceTemplateId).toBeNull();
  });

  it("persists notifications in Postgres for other managers on create, update, and delete", async () => {
    const trainingService = new TrainingService(repo, notify);

    const created = await trainingService.createTemplate(manager1Id, orgId, {
      name: "Notify Test",
      sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
    });
    await trainingService.updateTemplate(manager1Id, orgId, created.id, {
      name: "Notify Test Updated",
    });
    await trainingService.deleteTemplate(manager1Id, orgId, created.id);

    const manager2Notifications = await prisma.notification.findMany({
      where: { userId: manager2Id },
      orderBy: { id: "asc" },
    });
    expect(manager2Notifications).toHaveLength(3);

    const expectedPayload = { orgId, templateId: created.id };
    expect(manager2Notifications.map((n) => n.type)).toEqual([
      TRAINING_TEMPLATE_CREATED,
      TRAINING_TEMPLATE_UPDATED,
      TRAINING_TEMPLATE_DELETED,
    ]);
    for (const notification of manager2Notifications) {
      expect(notification.readAt).toBeNull();
      expect(notification.payload).toEqual(expectedPayload);
    }

    const otherUsersNotifications = await prisma.notification.findMany({
      where: { userId: { in: [manager1Id, athleteId] } },
    });
    expect(otherUsersNotifications).toHaveLength(0);
  });

  it("supports uppercase orgId in TrainingService getTemplate and updateTemplate", async () => {
    const trainingService = new TrainingService(repo, notify);
    const upperOrgId = orgId.toUpperCase();

    const created = await trainingService.createTemplate(manager1Id, upperOrgId, {
      name: "Uppercase Service Plan",
      sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
    });

    const fetched = await trainingService.getTemplate(
      manager1Id,
      upperOrgId,
      created.id
    );
    expect(fetched.id).toBe(created.id);

    const updated = await trainingService.updateTemplate(
      manager1Id,
      upperOrgId,
      created.id,
      { name: "Uppercase Updated" }
    );
    expect(updated.name).toBe("Uppercase Updated");
  });

  it("handles concurrent delete and update without P2003", async () => {
    for (let i = 0; i < 5; i++) {
      const created = await repo.create({
        orgId,
        name: `Race Delete Update ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const [deleteResult, updateResult] = await Promise.allSettled([
        repo.delete(orgId, created.id),
        repo.update(orgId, created.id, {
          name: `Updated ${i}`,
          sessions: [
            { sessionType: "cuestas", dayOffset: 1 },
            { sessionType: "fartlek", dayOffset: 3 },
          ],
        }),
      ]);

      expect(deleteResult.status).toBe("fulfilled");
      if (updateResult.status === "rejected") {
        expect(updateResult.reason).toBeInstanceOf(TrainingNotFoundError);
      }
      expect(await repo.findById(created.id)).toBeNull();
    }
  });

  it("serializes concurrent updates without P2002", async () => {
    for (let i = 0; i < 5; i++) {
      const created = await repo.create({
        orgId,
        name: `Race Updates ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const [resA, resB] = await Promise.allSettled([
        repo.update(orgId, created.id, {
          name: "Winner A",
          sessions: [
            { sessionType: "intervalos", dayOffset: 1 },
            { sessionType: "cuestas", dayOffset: 2 },
          ],
        }),
        repo.update(orgId, created.id, {
          name: "Winner B",
          sessions: [
            { sessionType: "fartlek", dayOffset: 4 },
            { sessionType: "tirada_larga", dayOffset: 6 },
          ],
        }),
      ]);

      expect(resA.status).toBe("fulfilled");
      expect(resB.status).toBe("fulfilled");

      const finalTemplate = await repo.findById(created.id);
      expect(finalTemplate).not.toBeNull();
      expect(["Winner A", "Winner B"]).toContain(finalTemplate?.name);
      expect(finalTemplate?.sessions).toHaveLength(2);
      if (finalTemplate?.name === "Winner A") {
        expect(finalTemplate.sessions.map((s) => s.sessionType)).toEqual([
          "intervalos",
          "cuestas",
        ]);
      } else {
        expect(finalTemplate?.sessions.map((s) => s.sessionType)).toEqual([
          "fartlek",
          "tirada_larga",
        ]);
      }
    }
  });

  it("handles concurrent deletes without P2025", async () => {
    for (let i = 0; i < 5; i++) {
      const created = await repo.create({
        orgId,
        name: `Race Deletes ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const results = await Promise.allSettled([
        repo.delete(orgId, created.id),
        repo.delete(orgId, created.id),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(TrainingNotFoundError);
      expect(await repo.findById(created.id)).toBeNull();
    }
  });

  it("assigns template via TrainingService with real notify() and keeps copies after template update/delete", async () => {
    const trainingService = new TrainingService(repo, notify);
    const otherAthlete = await prisma.user.create({
      data: { email: `${PREFIX}ath2@test.com`, nick: "Athlete2" },
    });
    await prisma.membership.create({
      data: { orgId, userId: otherAthlete.id, role: "athlete" },
    });

    const created = await trainingService.createTemplate(manager1Id, orgId, {
      name: "Club Block",
      sessions: [
        { sessionType: "rodaje", dayOffset: 0, targetDistanceM: 7000 },
        { sessionType: "tirada_larga", dayOffset: 3, targetDistanceM: 18000 },
      ],
    });

    const assigned = await trainingService.assignTemplateToGroup(
      manager1Id,
      orgId,
      {
        templateId: created.id,
        groupId,
        startDate: "2026-03-27",
      }
    );

    expect(assigned).toHaveLength(2);
    expect(assigned[0].scheduledAt).toEqual(new Date("2026-03-26T23:00:00.000Z"));
    expect(assigned[1].scheduledAt).toEqual(new Date("2026-03-29T22:00:00.000Z"));

    const athleteNotifications = await prisma.notification.findMany({
      where: { userId: athleteId, type: TRAINING_TEMPLATE_ASSIGNED },
    });
    expect(athleteNotifications).toHaveLength(1);
    expect(athleteNotifications[0].payload).toEqual({
      orgId,
      templateId: created.id,
      groupId,
    });

    const nonMemberNotifications = await prisma.notification.findMany({
      where: {
        userId: { in: [otherAthlete.id, manager1Id, manager2Id] },
        type: TRAINING_TEMPLATE_ASSIGNED,
      },
    });
    expect(nonMemberNotifications).toHaveLength(0);

    await trainingService.updateTemplate(manager1Id, orgId, created.id, {
      name: "Modified Later",
      sessions: [{ sessionType: "cuestas", dayOffset: 1, targetDistanceM: 3000 }],
    });

    const afterUpdate = await prisma.trainingSession.findMany({
      where: { groupId },
      orderBy: { scheduledAt: "asc" },
    });
    expect(afterUpdate).toHaveLength(2);
    expect(afterUpdate[0].sessionType).toBe("rodaje");
    expect(afterUpdate[0].targetDistanceM).toBe(7000);

    await trainingService.deleteTemplate(manager1Id, orgId, created.id);

    const afterDelete = await prisma.trainingSession.findMany({
      where: { groupId },
      orderBy: { scheduledAt: "asc" },
    });
    expect(afterDelete).toHaveLength(2);
    expect(afterDelete[0].sourceTemplateId).toBeNull();
    expect(afterDelete[1].sourceTemplateId).toBeNull();
  });

  it("serializes concurrent assignTemplateToGroup with delete and update without P2003", async () => {
    for (let i = 0; i < 5; i++) {
      const template = await repo.create({
        orgId,
        name: `Race Assign Delete ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 5000 }],
      });

      const [deleteResult, assignResult] = await Promise.allSettled([
        repo.delete(orgId, template.id),
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId,
          startDate: "2026-06-01",
        }),
      ]);

      expect(deleteResult.status).toBe("fulfilled");
      if (assignResult.status === "rejected") {
        expect(assignResult.reason).toBeInstanceOf(TrainingNotFoundError);
      } else {
        expect(assignResult.value).toHaveLength(1);
      }
    }

    for (let i = 0; i < 5; i++) {
      const template = await repo.create({
        orgId,
        name: `Race Assign Update ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 5000 }],
      });

      const [updateResult, assignResult] = await Promise.allSettled([
        repo.update(orgId, template.id, {
          name: `Updated ${i}`,
          sessions: [
            { sessionType: "intervalos", dayOffset: 1, targetDistanceM: 8000 },
            { sessionType: "cuestas", dayOffset: 2, targetDistanceM: 4000 },
          ],
        }),
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId,
          startDate: "2026-06-01",
        }),
      ]);

      expect(updateResult.status).toBe("fulfilled");
      expect(assignResult.status).toBe("fulfilled");
      if (assignResult.status === "fulfilled") {
        expect([1, 2]).toContain(assignResult.value.length);
      }
    }
  });

  it("handles concurrent assignTemplateToGroup and group delete without P2003", async () => {
    for (let i = 0; i < 5; i++) {
      const template = await repo.create({
        orgId,
        name: `Race Assign Group Delete ${i}`,
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });
      const tempGroup = await prisma.group.create({
        data: { orgId, name: `${PREFIX}TempGroup-${i}` },
      });

      const [groupDeleteResult, assignResult] = await Promise.allSettled([
        prisma.group.delete({ where: { id: tempGroup.id } }),
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId: tempGroup.id,
          startDate: "2026-06-01",
        }),
      ]);

      expect(groupDeleteResult.status).toBe("fulfilled");
      if (assignResult.status === "rejected") {
        expect(assignResult.reason).toBeInstanceOf(TrainingNotFoundError);
      } else {
        expect(assignResult.value).toHaveLength(1);
      }
    }
  });

  it("serializes concurrent identical assignTemplateToGroup calls so only one copy and notification batch is created (#238 row 10)", async () => {
    const trainingService = new TrainingService(repo, notify);
    const template = await trainingService.createTemplate(manager1Id, orgId, {
      name: "Double Click Protection",
      sessions: [
        { sessionType: "rodaje", dayOffset: 0, targetDistanceM: 7000 },
        { sessionType: "cuestas", dayOffset: 2, targetDistanceM: 4000 },
      ],
    });

    const results = await Promise.allSettled([
      trainingService.assignTemplateToGroup(manager1Id, orgId, {
        templateId: template.id,
        groupId,
        startDate: "2026-06-15",
      }),
      trainingService.assignTemplateToGroup(manager1Id, orgId, {
        templateId: template.id,
        groupId,
        startDate: "2026-06-15",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(TrainingConflictError);

    const sessions = await prisma.trainingSession.findMany({
      where: { orgId, groupId, sourceTemplateId: template.id },
    });
    expect(sessions).toHaveLength(2);

    const notifications = await prisma.notification.findMany({
      where: { userId: athleteId, type: TRAINING_TEMPLATE_ASSIGNED },
    });
    expect(notifications).toHaveLength(1);
  });

  it("enforces club boundaries and manager/athlete roles for schedule queries via TrainingService in Postgres", async () => {
    const trainingService = new TrainingService(repo, notify);
    const outsider = await prisma.user.create({
      data: { email: `${PREFIX}outsider@test.com`, nick: "Outsider" },
    });
    await prisma.membership.create({
      data: { orgId: otherOrgId, userId: outsider.id, role: "manager" },
    });

    const groupSession = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-01T08:00:00.000Z"),
        groupId,
      },
    });
    const freeSession = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-10-02T08:00:00.000Z"),
        athleteId,
      },
    });

    const managerSessions = await trainingService.listClubSessions(
      manager1Id,
      orgId.toUpperCase()
    );
    expect(managerSessions.map((s) => s.id)).toEqual([
      groupSession.id,
      freeSession.id,
    ]);

    await expect(
      trainingService.listClubSessions(outsider.id, orgId)
    ).rejects.toThrow(TrainingNotFoundError);

    await expect(
      trainingService.getAthleteSchedule(outsider.id, orgId, athleteId)
    ).rejects.toThrow(TrainingNotFoundError);
  });

  it("persists real Postgres notifications with IDs only for Customized Session CRUD and group session edits/deletes", async () => {
    const trainingService = new TrainingService(repo, notify);

    const groupSession = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        scheduledAt: new Date("2026-10-10T08:00:00.000Z"),
        groupId: secondGroupId,
      },
    });

    const customized = await trainingService.createCustomizedSession(
      manager1Id,
      orgId,
      {
        athleteId,
        customizesSessionId: groupSession.id,
        sessionType: "rodaje",
        scheduledAt: "2026-10-10",
        targetDistanceM: 6000,
      }
    );

    await trainingService.updateManagerSession(manager1Id, orgId, groupSession.id, {
      sessionType: "intervalos",
    });
    await trainingService.deleteManagerSession(manager1Id, orgId, groupSession.id);

    await trainingService.updateManagerSession(manager1Id, orgId, customized.id, {
      targetDistanceM: 7000,
    });
    await trainingService.deleteManagerSession(manager1Id, orgId, customized.id);

    const athlete1Notifications = await prisma.notification.findMany({
      where: { userId: athleteId },
      orderBy: { id: "asc" },
    });
    expect(athlete1Notifications.map((n) => n.type)).toEqual([
      CUSTOMIZED_SESSION_CREATED,
      CUSTOMIZED_SESSION_UPDATED,
      CUSTOMIZED_SESSION_DELETED,
    ]);
    for (const notification of athlete1Notifications) {
      expect(notification.payload).toEqual({
        orgId,
        sessionId: customized.id,
        athleteId,
      });
    }

    const athlete2Notifications = await prisma.notification.findMany({
      where: { userId: secondAthleteId },
      orderBy: { id: "asc" },
    });
    expect(athlete2Notifications.map((n) => n.type)).toEqual([
      TRAINING_SESSION_UPDATED,
      TRAINING_SESSION_DELETED,
    ]);
    for (const notification of athlete2Notifications) {
      expect(notification.payload).toEqual({
        orgId,
        sessionId: groupSession.id,
        groupId: secondGroupId,
      });
    }
  });

  it("serializes concurrent duplicate createCustomizedSession calls for the same group session and athlete", async () => {
    const trainingService = new TrainingService(repo, notify);
    const groupSession = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-10-15T08:00:00.000Z"),
        groupId,
      },
    });

    const results = await Promise.allSettled([
      trainingService.createCustomizedSession(manager1Id, orgId, {
        athleteId,
        customizesSessionId: groupSession.id,
        sessionType: "rodaje",
        scheduledAt: "2026-10-15",
        targetDistanceM: 5000,
      }),
      trainingService.createCustomizedSession(manager2Id, orgId, {
        athleteId,
        customizesSessionId: groupSession.id,
        sessionType: "cuestas",
        scheduledAt: "2026-10-15",
        targetDistanceM: 4000,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(TrainingConflictError);
    expect((rejected[0].reason as TrainingConflictError).code).toBe(
      CUSTOMIZED_SESSION_ALREADY_EXISTS
    );

    const rows = await prisma.trainingSession.findMany({
      where: {
        orgId,
        origin: "customized",
        athleteId,
        customizesSessionId: groupSession.id,
      },
    });
    expect(rows).toHaveLength(1);

    const notifications = await prisma.notification.findMany({
      where: { userId: athleteId, type: CUSTOMIZED_SESSION_CREATED },
    });
    expect(notifications).toHaveLength(1);
  });

  it("serializes concurrent deleteManagerSession calls without P2025 (#238 row 18)", async () => {
    for (let i = 0; i < 5; i++) {
      const groupSession = await prisma.trainingSession.create({
        data: {
          orgId,
          origin: "template",
          sessionType: "rodaje",
          scheduledAt: new Date(`2026-11-0${i + 1}T08:00:00.000Z`),
          groupId,
        },
      });

      const results = await Promise.allSettled([
        repo.deleteManagerSession(orgId, groupSession.id),
        repo.deleteManagerSession(orgId, groupSession.id),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(TrainingNotFoundError);
    }
  });

  it("blocks Manager update, delete, and customize behind an uncommitted SessionLog insert via FOR UPDATE", async () => {
    const cases: Array<{
      name: string;
      scheduledAt: Date;
      run: (
        repoClient: PrismaTrainingRepository,
        sessionId: string
      ) => Promise<unknown>;
    }> = [
      {
        name: "update",
        scheduledAt: new Date("2026-12-01T08:00:00.000Z"),
        run: (repoClient: PrismaTrainingRepository, sessionId: string) =>
          repoClient.updateManagerSession(orgId, sessionId, {
            sessionType: "cuestas",
          }),
      },
      {
        name: "delete",
        scheduledAt: new Date("2026-12-02T08:00:00.000Z"),
        run: (repoClient: PrismaTrainingRepository, sessionId: string) =>
          repoClient.deleteManagerSession(orgId, sessionId),
      },
      {
        name: "customize",
        scheduledAt: new Date("2026-12-03T08:00:00.000Z"),
        run: (repoClient: PrismaTrainingRepository, sessionId: string) =>
          repoClient.createCustomizedSession({
            orgId,
            athleteId,
            customizesSessionId: sessionId,
            sessionType: "intervalos",
            scheduledAt: "2026-12-03",
            targetDistanceM: 5000,
            targetDurationS: null,
            targetPaceSPerKm: null,
          }),
      },
    ];

    for (const testCase of cases) {
      const session = await prisma.trainingSession.create({
        data: {
          orgId,
          origin: "template",
          sessionType: "rodaje",
          targetDistanceM: 8000,
          scheduledAt: testCase.scheduledAt,
          groupId,
        },
      });

      const outcome = await withLockHarness(async (harness) => {
        // Inserting SessionLog takes FOR KEY SHARE on sessions(id); only FOR UPDATE blocks on it.
        const gate = await harness.holdLock(`log-${testCase.name}`, (tx) =>
          tx.sessionLog.create({
            data: {
              sessionId: session.id,
              athleteId,
              completed: true,
              performedAt: new Date("2026-12-01T10:00:00.000Z"),
            },
          })
        );
        const managerClient = harness.client(`manager-${testCase.name}`);
        const operation = harness.track(
          testCase.run(new PrismaTrainingRepository(managerClient.db), session.id)
        );

        await harness.waitUntilWaiting(gate, [
          {
            name: testCase.name,
            client: managerClient,
            queryFragment: "FROM sessions",
          },
        ]);

        gate.release();
        return operation.then(
          () => ({ rejected: false as const }),
          (reason: unknown) => ({ rejected: true as const, reason })
        );
      });

      expect(outcome.rejected).toBe(true);
      if (outcome.rejected) {
        expect(outcome.reason).toBeInstanceOf(TrainingConflictError);
        expect((outcome.reason as TrainingConflictError).code).toBe(
          SESSION_ALREADY_LOGGED
        );
      }
      const persisted = await prisma.trainingSession.findUnique({
        where: { id: session.id },
      });
      expect(persisted?.sessionType).toBe("rodaje");
    }
  });

  it("blocks deleteManagerSession behind an uncommitted Event link via FOR UPDATE and rejects with SESSION_LINKED_TO_EVENT", async () => {
    const session = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        scheduledAt: new Date("2026-12-10T08:00:00.000Z"),
        groupId,
      },
    });

    const outcome = await withLockHarness(async (harness) => {
      // Linking an Event takes FOR KEY SHARE on sessions(id); FOR UPDATE serializes deleteManagerSession behind it.
      const gate = await harness.holdLock("event-link", (tx) =>
        tx.event.create({
          data: {
            orgId,
            title: `${PREFIX}ConcurrentLinkedEvent`,
            location: "Parque",
            startsAt: new Date("2026-12-10T09:00:00.000Z"),
            sessionId: session.id,
            createdBy: manager1Id,
          },
        })
      );
      const deleteClient = harness.client("delete-linked");
      const deletion = harness.track(
        new PrismaTrainingRepository(deleteClient.db).deleteManagerSession(
          orgId,
          session.id
        )
      );

      await harness.waitUntilWaiting(gate, [
        {
          name: "delete",
          client: deleteClient,
          queryFragment: "FROM sessions",
        },
      ]);

      gate.release();
      return deletion.then(
        () => ({ rejected: false as const }),
        (reason: unknown) => ({ rejected: true as const, reason })
      );
    });

    expect(outcome.rejected).toBe(true);
    if (outcome.rejected) {
      expect(outcome.reason).toBeInstanceOf(TrainingConflictError);
      expect((outcome.reason as TrainingConflictError).code).toBe(
        SESSION_LINKED_TO_EVENT
      );
    }
    const persistedEvent = await prisma.event.findFirst({
      where: { orgId, title: `${PREFIX}ConcurrentLinkedEvent` },
      select: { sessionId: true },
    });
    expect(persistedEvent?.sessionId).toBe(session.id);
  });

  it("supports TrainingService.createFreeSession inside an external transaction (atomic commit and rollback for #142) and cascades SessionLog on deleteFreeSession", async () => {
    const trainingService = new TrainingService(repo, notify);

    // External tx rollback must also roll back the created Free Session
    await expect(
      prisma.$transaction(async (tx) => {
        await trainingService.createFreeSession(
          athleteId,
          orgId,
          {
            sessionType: "rodaje",
            scheduledAt: "2026-12-15",
            targetDistanceM: 8000,
            targetDurationS: 2400,
            targetPaceSPerKm: 300,
          },
          tx
        );
        throw new Error("Simulated #142 SessionLog failure");
      })
    ).rejects.toThrow("Simulated #142 SessionLog failure");

    const afterRollback = await prisma.trainingSession.findMany({
      where: { orgId, origin: "free", athleteId },
    });
    expect(afterRollback).toHaveLength(0);

    // External tx commit persists both Free Session and SessionLog atomically
    const created = await prisma.$transaction(async (tx) => {
      const session = await trainingService.createFreeSession(
        athleteId,
        orgId,
        {
          sessionType: "fartlek",
          scheduledAt: "2026-12-16",
          targetDistanceM: 10000,
          targetDurationS: 3000,
          targetPaceSPerKm: 300,
        },
        tx
      );
      await tx.sessionLog.create({
        data: {
          sessionId: session.id,
          athleteId,
          completed: true,
          performedAt: new Date("2026-12-16T10:00:00.000Z"),
        },
      });
      return session;
    });

    const logsBeforeDelete = await prisma.sessionLog.findMany({
      where: { sessionId: created.id },
      select: { id: true },
    });
    expect(logsBeforeDelete).toHaveLength(1);

    await repo.deleteFreeSession(orgId, athleteId, created.id);
    expect(
      await prisma.trainingSession.findUnique({ where: { id: created.id } })
    ).toBeNull();
    expect(
      await prisma.sessionLog.findMany({
        where: { sessionId: created.id },
        select: { id: true },
      })
    ).toHaveLength(0);
  });

  it("serializes concurrent deleteFreeSession calls without P2025", async () => {
    for (let i = 0; i < 5; i++) {
      const freeSession = await repo.createFreeSession({
        orgId,
        athleteId,
        sessionType: "rodaje",
        scheduledAt: `2026-12-2${i}`,
        targetDistanceM: 5000,
        targetDurationS: null,
        targetPaceSPerKm: null,
      });

      const results = await Promise.allSettled([
        repo.deleteFreeSession(orgId, athleteId, freeSession.id),
        repo.deleteFreeSession(orgId, athleteId, freeSession.id),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(TrainingNotFoundError);
    }
  });

  it("serializes deleteFreeSession behind an uncommitted SessionLog insert via FOR UPDATE and cascades cleanly", async () => {
    const freeSession = await repo.createFreeSession({
      orgId,
      athleteId,
      sessionType: "cuestas",
      scheduledAt: "2026-12-28",
      targetDistanceM: 6000,
      targetDurationS: null,
      targetPaceSPerKm: null,
    });

    const outcome = await withLockHarness(async (harness) => {
      // Inserting SessionLog takes FOR KEY SHARE on sessions(id); FOR UPDATE blocks until commit.
      const gate = await harness.holdLock("free-log-insert", (tx) =>
        tx.sessionLog.create({
          data: {
            sessionId: freeSession.id,
            athleteId,
            completed: true,
            performedAt: new Date("2026-12-28T10:00:00.000Z"),
          },
        })
      );
      const deleteClient = harness.client("free-delete");
      const deletion = harness.track(
        new PrismaTrainingRepository(deleteClient.db).deleteFreeSession(
          orgId,
          athleteId,
          freeSession.id
        )
      );

      await harness.waitUntilWaiting(gate, [
        {
          name: "deleteFreeSession",
          client: deleteClient,
          queryFragment: "FROM sessions",
        },
      ]);

      gate.release();
      return deletion.then(
        () => ({ ok: true as const }),
        (reason: unknown) => ({ ok: false as const, reason })
      );
    });

    expect(outcome).toEqual({ ok: true });
    expect(
      await prisma.trainingSession.findUnique({ where: { id: freeSession.id } })
    ).toBeNull();
    expect(
      await prisma.sessionLog.findMany({
        where: { sessionId: freeSession.id },
        select: { id: true },
      })
    ).toHaveLength(0);
  });

  it("preserves Manager Feedback on an Event linked to the session when the Athlete updates or deletes their SessionLog (#142, #2)", async () => {
    await prisma.user.update({
      where: { id: athleteId },
      data: {
        healthConsentAt: new Date(),
        healthConsentVersion: CURRENT_HEALTH_CONSENT_VERSION,
      },
    });

    const session = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "tirada_larga",
        targetDistanceM: 18000,
        scheduledAt: new Date("2026-12-01T08:00:00.000Z"),
        groupId,
      },
    });
    const event = await prisma.event.create({
      data: {
        orgId,
        title: `${PREFIX}FeedbackEvent`,
        location: "Casa de Campo",
        startsAt: new Date("2026-12-01T08:00:00.000Z"),
        sessionId: session.id,
        createdBy: manager1Id,
      },
    });
    const feedback = await prisma.feedback.create({
      data: {
        eventId: event.id,
        athleteId,
        managerId: manager1Id,
        body: "Gran progresión en los últimos 5 km",
      },
    });

    const createdLog = await repo.createSessionLog({
      orgId,
      sessionId: session.id,
      athleteId,
      completed: true,
      rpe: 7,
      distanceM: 18000,
      durationS: 5400,
      extra: { avg_heart_rate_bpm: 152 },
    });

    const updatedLog = await repo.updateSessionLog(orgId, athleteId, session.id, {
      rpe: 8,
      distanceM: 18500,
      durationS: 5520,
      extra: { avg_heart_rate_bpm: 155, max_heart_rate_bpm: 178 },
    });
    expect(updatedLog.id).toBe(createdLog.id);
    expect(updatedLog.rpe).toBe(8);
    expect(updatedLog.distanceM).toBe(18500);

    const feedbackAfterUpdate = await prisma.feedback.findUnique({
      where: { id: feedback.id },
    });
    expect(feedbackAfterUpdate).toEqual(feedback);

    await repo.deleteSessionLog(orgId, athleteId, session.id);
    const feedbackAfterDelete = await prisma.feedback.findUnique({
      where: { id: feedback.id },
    });
    expect(feedbackAfterDelete).toEqual(feedback);
  });

  it("handles concurrent duplicate createSessionLog calls via unique index returning SESSION_LOG_ALREADY_EXISTS (#238 row 11)", async () => {
    for (let i = 0; i < 4; i++) {
      const session = await prisma.trainingSession.create({
        data: {
          orgId,
          origin: "template",
          sessionType: "rodaje",
          scheduledAt: new Date(`2026-12-0${i + 1}T08:00:00.000Z`),
          groupId,
        },
      });

      const results = await Promise.allSettled([
        repo.createSessionLog({
          orgId,
          sessionId: session.id,
          athleteId,
          completed: true,
          rpe: null,
          distanceM: 10000,
          durationS: 3000,
          extra: null,
        }),
        repo.createSessionLog({
          orgId,
          sessionId: session.id,
          athleteId,
          completed: true,
          rpe: null,
          distanceM: 10000,
          durationS: 3000,
          extra: null,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(TrainingConflictError);
      expect((rejected[0].reason as TrainingConflictError).code).toBe(
        SESSION_LOG_ALREADY_EXISTS
      );

      expect(
        await prisma.sessionLog.count({
          where: { sessionId: session.id, athleteId },
        })
      ).toBe(1);
    }
  });

  it("serializes concurrent deleteSessionLog calls without P2025", async () => {
    for (let i = 0; i < 4; i++) {
      const session = await prisma.trainingSession.create({
        data: {
          orgId,
          origin: "free",
          sessionType: "rodaje",
          scheduledAt: new Date(`2026-12-1${i}T08:00:00.000Z`),
          athleteId,
        },
      });
      await repo.createSessionLog({
        orgId,
        sessionId: session.id,
        athleteId,
        completed: true,
        rpe: null,
        distanceM: 5000,
        durationS: 1500,
        extra: null,
      });

      const results = await Promise.allSettled([
        repo.deleteSessionLog(orgId, athleteId, session.id),
        repo.deleteSessionLog(orgId, athleteId, session.id),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(TrainingNotFoundError);
    }
  });

  it("serializes createSessionLog with health data against purgeHealthData on users(id) leaving zero residual health metrics", async () => {
    await prisma.user.update({
      where: { id: athleteId },
      data: {
        healthConsentAt: new Date(),
        healthConsentVersion: CURRENT_HEALTH_CONSENT_VERSION,
      },
    });

    const session = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "free",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-20T08:00:00.000Z"),
        athleteId,
      },
    });

    let openGate!: () => void;
    const gatePromise = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let reportPid!: (pid: number) => void;
    const pidPromise = new Promise<number>((resolve) => {
      reportPid = resolve;
    });

    await withLockHarness(async (harness) => {
      const logClient = harness.client("log-health-writer", {
        transactionTimeoutMs: 15_000,
      });
      const purgeClient = harness.client("purge-health", {
        transactionTimeoutMs: 15_000,
      });

      const logWrite = harness.track(
        new PrismaTrainingRepository(logClient.db).createSessionLog(
          {
            orgId,
            sessionId: session.id,
            athleteId,
            completed: true,
            rpe: 9,
            distanceM: 10000,
            durationS: 2900,
            extra: { avg_heart_rate_bpm: 170, max_heart_rate_bpm: 192 },
          },
          async (_log, tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
              SELECT pg_backend_pid() AS pid
            `;
            reportPid(pid);
            await gatePromise;
          }
        )
      );

      const holderPid = await pidPromise;
      const purge = harness.track(
        new PrismaUserRepository(purgeClient.db).purgeHealthData(athleteId)
      );

      try {
        await harness.waitUntilWaiting(
          {
            pid: holderPid,
            applicationName: logClient.applicationName,
            release: openGate,
            failure: () => undefined,
          },
          [
            {
              name: "purgeHealthData",
              client: purgeClient,
              queryFragment: "FROM users",
            },
          ]
        );
      } finally {
        openGate();
      }

      await logWrite;
      await purge;
    });

    const persisted = await prisma.sessionLog.findUnique({
      where: {
        sessionId_athleteId: { sessionId: session.id, athleteId },
      },
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.rpe).toBeNull();
    expect(persisted?.extra).toBeNull();
    expect(persisted?.distanceM).toBe(10000);
  });

  it("serializes createSessionLog behind an in-flight createCustomizedSession via sessions(id) lock and rejects with SESSION_SUBSTITUTED", async () => {
    const groupSession = await prisma.trainingSession.create({
      data: {
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-12-22T08:00:00.000Z"),
        groupId,
      },
    });

    let openGate!: () => void;
    const gatePromise = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let reportPid!: (pid: number) => void;
    const pidPromise = new Promise<number>((resolve) => {
      reportPid = resolve;
    });

    const outcome = await withLockHarness(async (harness) => {
      const managerClient = harness.client("customize-holder", {
        transactionTimeoutMs: 15_000,
      });
      const athleteClient = harness.client("log-waiter", {
        transactionTimeoutMs: 15_000,
      });

      const customize = harness.track(
        new PrismaTrainingRepository(managerClient.db).createCustomizedSession(
          {
            orgId,
            athleteId,
            customizesSessionId: groupSession.id,
            sessionType: "rodaje",
            scheduledAt: "2026-12-22",
            targetDistanceM: 6000,
            targetDurationS: null,
            targetPaceSPerKm: null,
          },
          async (_sessionId, tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
              SELECT pg_backend_pid() AS pid
            `;
            reportPid(pid);
            await gatePromise;
          }
        )
      );

      const holderPid = await pidPromise;
      const logAttempt = harness.track(
        new PrismaTrainingRepository(athleteClient.db).createSessionLog({
          orgId,
          sessionId: groupSession.id,
          athleteId,
          completed: true,
          rpe: null,
          distanceM: 8000,
          durationS: 2400,
          extra: null,
        })
      );

      try {
        await harness.waitUntilWaiting(
          {
            pid: holderPid,
            applicationName: managerClient.applicationName,
            release: openGate,
            failure: () => undefined,
          },
          [
            {
              name: "createSessionLog",
              client: athleteClient,
              queryFragment: "FROM sessions",
            },
          ]
        );
      } finally {
        openGate();
      }

      await customize;
      return logAttempt.then(
        () => ({ rejected: false as const }),
        (reason: unknown) => ({ rejected: true as const, reason })
      );
    });

    expect(outcome.rejected).toBe(true);
    if (outcome.rejected) {
      expect(outcome.reason).toBeInstanceOf(TrainingConflictError);
      expect((outcome.reason as TrainingConflictError).code).toBe(
        SESSION_SUBSTITUTED
      );
    }
    expect(
      await prisma.sessionLog.count({
        where: { sessionId: groupSession.id, athleteId },
      })
    ).toBe(0);
  });

  it("leaves no residual Free Session in Postgres when createFreeSessionWithLog fails health consent", async () => {
    await expect(
      repo.createFreeSessionWithLog({
        orgId,
        athleteId,
        session: {
          sessionType: "cuestas",
          scheduledAt: "2026-12-24",
          targetDistanceM: 7000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        },
        log: {
          completed: true,
          rpe: 8,
          distanceM: 7000,
          durationS: 2200,
          extra: null,
        },
      })
    ).rejects.toThrow(HealthConsentRequiredError);

    expect(
      await prisma.trainingSession.count({
        where: { orgId, origin: "free", athleteId },
      })
    ).toBe(0);
  });
});
