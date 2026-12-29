import type {
  MembershipRole,
  SessionOrigin,
  SessionType,
} from "@/generated/prisma/client";
import { describe, expect, it } from "vitest";
import {
  CUSTOMIZED_SESSION_ALREADY_EXISTS,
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
import type {
  SessionLogData,
  TrainingRepository,
  TrainingSessionData,
  TrainingSessionMutationTarget,
} from "@/lib/training/types";
import { computeScheduledAtUtc } from "@/lib/training/units";

const UNKNOWN_ID = "33333333-3333-4333-8333-333333333333";

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export interface SeedSessionInput {
  orgId: string;
  origin: SessionOrigin;
  sessionType: SessionType;
  scheduledAt: Date;
  groupId?: string | null;
  athleteId?: string | null;
  sourceTemplateId?: string | null;
  customizesSessionId?: string | null;
  targetDistanceM?: number | null;
  targetDurationS?: number | null;
  targetPaceSPerKm?: number | null;
}

export interface TrainingRepositoryFixture {
  repo: TrainingRepository;
  orgId: string;
  otherOrgId: string;
  manager1Id: string;
  manager2Id: string;
  athleteId: string;
  secondAthleteId: string;
  // Contains only athleteId (assignment notification tests assert [athleteId]).
  groupId: string;
  // Shared by athleteId and secondAthleteId.
  secondGroupId: string;
  // Contains no members.
  emptyGroupId: string;
  otherOrgGroupId: string;
  seedTemplateAssignment(groupId: string, templateId: string): Promise<void>;
  seedSession(input: SeedSessionInput): Promise<TrainingSessionData>;
  seedSessionLog(sessionId: string, athleteId: string): Promise<void>;
  seedLinkedEvent(
    orgId: string,
    sessionId: string,
    cancelledAt?: Date | null
  ): Promise<void>;
  removeMember(orgId: string, userId: string): Promise<void>;
  setMemberRole(
    orgId: string,
    userId: string,
    role: MembershipRole
  ): Promise<void>;
  removeAthleteFromGroup(groupId: string, athleteId: string): Promise<void>;
  deleteGroup(groupId: string): Promise<void>;
  setHealthConsent(
    userId: string,
    at: Date | null,
    version?: number | null
  ): Promise<void>;
  hasHealthConsent(userId: string): Promise<boolean>;
  countHealthConsentAudits(userId: string): Promise<number>;
  getSessionLog(
    sessionId: string,
    athleteId: string
  ): Promise<SessionLogData | null>;
}

/** Shared contract suite run against both InMemoryTrainingRepository and PrismaTrainingRepository. */
export function runTrainingRepositoryContract(
  name: string,
  getFixture: () => TrainingRepositoryFixture
) {
  describe(`TrainingRepository contract: ${name}`, () => {
    it("finds role and other manager IDs", async () => {
      const { repo, orgId, otherOrgId, manager1Id, manager2Id, athleteId } =
        getFixture();

      expect(await repo.findRole(orgId, manager1Id)).toBe("manager");
      expect(await repo.findRole(orgId, athleteId)).toBe("athlete");
      expect(await repo.findRole(otherOrgId, manager1Id)).toBeNull();

      const otherManagers = await repo.findOtherManagerIds(orgId, manager1Id);
      expect(otherManagers).toEqual([manager2Id]);
    });

    it("creates template with reindexed session positions", async () => {
      const { repo, orgId, manager1Id } = getFixture();

      const template = await repo.create({
        orgId,
        name: "10K Base",
        createdBy: manager1Id,
        sessions: [
          { sessionType: "rodaje", dayOffset: 0, targetDistanceM: 5000 },
          { sessionType: "intervalos", dayOffset: 2, targetDistanceM: 8000 },
        ],
      });

      expect(template.id).toBeDefined();
      expect(template.name).toBe("10K Base");
      expect(template.sessions).toHaveLength(2);
      expect(template.sessions[0].position).toBe(0);
      expect(template.sessions[1].position).toBe(1);

      const found = await repo.findById(template.id);
      expect(found).toEqual(template);
    });

    it("lists all templates for manager and only assigned templates for athlete", async () => {
      const {
        repo,
        orgId,
        manager1Id,
        manager2Id,
        athleteId,
        groupId,
        seedTemplateAssignment,
      } = getFixture();

      const t1 = await repo.create({
        orgId,
        name: "Marathon Prep",
        createdBy: manager1Id,
        sessions: [
          {
            sessionType: "tirada_larga",
            dayOffset: 6,
            targetDistanceM: 20000,
          },
        ],
      });
      const t2 = await repo.create({
        orgId,
        name: "5K Speed",
        createdBy: manager2Id,
        sessions: [
          { sessionType: "fartlek", dayOffset: 1, targetDurationS: 2400 },
        ],
      });

      const managerList = await repo.listForManager(orgId);
      expect(managerList.map((t) => t.id)).toEqual(
        expect.arrayContaining([t1.id, t2.id])
      );

      expect(await repo.listForAthlete(orgId, athleteId)).toHaveLength(0);

      await seedTemplateAssignment(groupId, t1.id);

      const athleteList = await repo.listForAthlete(orgId, athleteId);
      expect(athleteList).toHaveLength(1);
      expect(athleteList[0].id).toBe(t1.id);
    });

    it("updates template name and sessions reindexing position", async () => {
      const { repo, orgId, manager1Id } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Initial Name",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      const updated = await repo.update(orgId, template.id, {
        name: "Updated Name",
        sessions: [
          { sessionType: "cuestas", dayOffset: 3 },
          { sessionType: "fartlek", dayOffset: 5 },
        ],
      });

      expect(updated.name).toBe("Updated Name");
      expect(updated.sessions).toHaveLength(2);
      expect(updated.sessions[0].sessionType).toBe("cuestas");
      expect(updated.sessions[0].position).toBe(0);
      expect(updated.sessions[1].sessionType).toBe("fartlek");
      expect(updated.sessions[1].position).toBe(1);
    });

    it("throws TrainingNotFoundError when updating or deleting missing or other-club template", async () => {
      const { repo, orgId, otherOrgId, manager1Id } = getFixture();

      const created = await repo.create({
        orgId,
        name: "Club A Plan",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        repo.update(otherOrgId, created.id, { name: "Hijack" })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(repo.delete(otherOrgId, created.id)).rejects.toThrow(
        TrainingNotFoundError
      );

      await expect(repo.delete(orgId, UNKNOWN_ID)).rejects.toThrow(
        TrainingNotFoundError
      );

      expect(await repo.findById(created.id)).not.toBeNull();
    });

    it("normalizes uppercase IDs consistently across reads and writes", async () => {
      const { repo, orgId, manager1Id } = getFixture();
      const upperOrgId = orgId.toUpperCase();

      expect(await repo.findRole(upperOrgId, manager1Id.toUpperCase())).toBe(
        "manager"
      );

      const created = await repo.create({
        orgId: upperOrgId,
        name: "Uppercase ID Plan",
        createdBy: manager1Id.toUpperCase(),
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      expect(created.orgId).toBe(orgId.toLowerCase());
      expect(await repo.findById(created.id.toUpperCase())).toEqual(created);
      expect(await repo.listForManager(upperOrgId)).toHaveLength(1);

      const updated = await repo.update(upperOrgId, created.id.toUpperCase(), {
        name: "Updated Uppercase",
      });
      expect(updated.name).toBe("Updated Uppercase");

      await repo.delete(upperOrgId, created.id.toUpperCase());
      expect(await repo.findById(created.id)).toBeNull();
    });

    it("rolls back create, update, and delete when afterWrite throws", async () => {
      const { repo, orgId, manager1Id } = getFixture();

      await expect(
        repo.create(
          {
            orgId,
            name: "Rolled Back Create",
            createdBy: manager1Id,
            sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
          },
          async () => {
            throw new Error("Simulated failure on create");
          }
        )
      ).rejects.toThrow("Simulated failure on create");
      expect(await repo.listForManager(orgId)).toHaveLength(0);

      const created = await repo.create({
        orgId,
        name: "Stable Name",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        repo.update(orgId, created.id, { name: "Rolled Back Update" }, async () => {
          throw new Error("Simulated failure on update");
        })
      ).rejects.toThrow("Simulated failure on update");
      expect((await repo.findById(created.id))?.name).toBe("Stable Name");

      await expect(
        repo.delete(orgId, created.id, async () => {
          throw new Error("Simulated failure on delete");
        })
      ).rejects.toThrow("Simulated failure on delete");
      expect(await repo.findById(created.id)).not.toBeNull();
    });

    it("assigns template to group by value at club 00:00 and passes group athlete IDs to afterAssign", async () => {
      const { repo, orgId, manager1Id, athleteId, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Spring DST Block",
        createdBy: manager1Id,
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDistanceM: 8000,
            targetPaceSPerKm: 300,
            targetDurationS: 2400,
          },
          { sessionType: "tirada_larga", dayOffset: 3, targetDistanceM: 22000 },
        ],
      });

      const notifiedAthleteIds: string[] = [];
      const createdSessions = await repo.assignTemplateToGroup(
        {
          orgId,
          templateId: template.id,
          groupId,
          // Europe/Madrid switches CET (UTC+1) -> CEST (UTC+2) on 2026-03-29
          startDate: "2026-03-27",
        },
        async (athleteIds) => {
          notifiedAthleteIds.push(...athleteIds);
        }
      );

      expect(createdSessions).toHaveLength(2);
      expect(createdSessions[0]).toMatchObject({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 8000,
        targetPaceSPerKm: 300,
        targetDurationS: 2400,
        groupId,
        athleteId: null,
        sourceTemplateId: template.id,
        scheduledAt: new Date("2026-03-26T23:00:00.000Z"),
      });
      expect(createdSessions[1]).toMatchObject({
        orgId,
        origin: "template",
        sessionType: "tirada_larga",
        targetDistanceM: 22000,
        targetPaceSPerKm: null,
        targetDurationS: null,
        groupId,
        athleteId: null,
        sourceTemplateId: template.id,
        scheduledAt: new Date("2026-03-29T22:00:00.000Z"),
      });
      expect(notifiedAthleteIds).toEqual([athleteId]);
    });

    it("supports empty group, reassignment, and past startDate", async () => {
      const { repo, orgId, manager1Id, emptyGroupId, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Reusable Block",
        createdBy: manager1Id,
        sessions: [{ sessionType: "cuestas", dayOffset: 0, targetDurationS: 1800 }],
      });

      const emptyGroupNotified: string[] = [];
      const firstBatch = await repo.assignTemplateToGroup(
        {
          orgId,
          templateId: template.id,
          groupId: emptyGroupId,
          startDate: "2020-01-15",
        },
        async (athleteIds) => {
          emptyGroupNotified.push(...athleteIds);
        }
      );

      expect(firstBatch).toHaveLength(1);
      expect(firstBatch[0].groupId).toBe(emptyGroupId);
      expect(firstBatch[0].scheduledAt).toEqual(
        new Date("2020-01-14T23:00:00.000Z")
      );
      expect(emptyGroupNotified).toEqual([]);

      const batchA = await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: "2026-05-01",
      });
      const batchB = await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: "2026-05-08",
      });

      expect(batchA[0].id).not.toBe(batchB[0].id);
      expect(batchA[0].scheduledAt).not.toEqual(batchB[0].scheduledAt);
    });

    it("throws TrainingNotFoundError when template or group is missing or belongs to another club", async () => {
      const { repo, orgId, otherOrgId, manager1Id, groupId, otherOrgGroupId } =
        getFixture();

      const template = await repo.create({
        orgId,
        name: "Club A Plan",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        repo.assignTemplateToGroup({
          orgId: otherOrgId,
          templateId: template.id,
          groupId: otherOrgGroupId,
          startDate: "2026-05-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId: otherOrgGroupId,
          startDate: "2026-05-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        repo.assignTemplateToGroup({
          orgId,
          templateId: UNKNOWN_ID,
          groupId,
          startDate: "2026-05-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId: UNKNOWN_ID,
          startDate: "2026-05-01",
        })
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("rolls back created sessions when afterAssign throws", async () => {
      const { repo, orgId, manager1Id, athleteId, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Rollback Plan",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      });

      await expect(
        repo.assignTemplateToGroup(
          {
            orgId,
            templateId: template.id,
            groupId,
            startDate: "2026-05-01",
          },
          async () => {
            throw new Error("Simulated failure on assign");
          }
        )
      ).rejects.toThrow("Simulated failure on assign");

      expect(await repo.listForAthlete(orgId, athleteId)).toHaveLength(0);
    });

    it("rejects duplicate assignment for the same template, group, and startDate while allowing another startDate", async () => {
      const { repo, orgId, manager1Id, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Overlap & Duplicate Block",
        createdBy: manager1Id,
        sessions: [
          { sessionType: "rodaje", dayOffset: 0, targetDistanceM: 6000 },
          { sessionType: "tirada_larga", dayOffset: 3, targetDistanceM: 16000 },
        ],
      });

      let notifyCalls = 0;
      await repo.assignTemplateToGroup(
        {
          orgId,
          templateId: template.id,
          groupId,
          startDate: "2026-06-01",
        },
        async () => {
          notifyCalls += 1;
        }
      );
      expect(notifyCalls).toBe(1);

      // Exact same (templateId, groupId, startDate) is rejected without notifying again
      await expect(
        repo.assignTemplateToGroup(
          {
            orgId,
            templateId: template.id,
            groupId,
            startDate: "2026-06-01",
          },
          async () => {
            notifyCalls += 1;
          }
        )
      ).rejects.toThrow(TrainingConflictError);
      expect(notifyCalls).toBe(1);

      // Different startDate (even overlapping on 2026-06-04) is still allowed
      const overlappingBatch = await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: "2026-06-04",
      });
      expect(overlappingBatch).toHaveLength(2);
    });

    it("accepts today and future startDate values", async () => {
      const { repo, orgId, manager1Id, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Today & Future Plan",
        createdBy: manager1Id,
        sessions: [{ sessionType: "rodaje", dayOffset: 0, targetDistanceM: 5000 }],
      });

      const now = new Date();
      const today = formatUtcDate(now);
      const future = formatUtcDate(
        new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30)
        )
      );

      const todayBatch = await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: today,
      });
      const futureBatch = await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: future,
      });

      expect(todayBatch).toHaveLength(1);
      expect(todayBatch[0].scheduledAt).toEqual(
        computeScheduledAtUtc(today, 0, "Europe/Madrid")
      );
      expect(futureBatch).toHaveLength(1);
      expect(futureBatch[0].scheduledAt).toEqual(
        computeScheduledAtUtc(future, 0, "Europe/Madrid")
      );
      expect(todayBatch[0].id).not.toBe(futureBatch[0].id);
    });

    it("documents known limit: rejects intermediate startDate when surrounding assignments already cover all planned signatures", async () => {
      const { repo, orgId, manager1Id, groupId } = getFixture();

      const template = await repo.create({
        orgId,
        name: "Periodic Weekly Rodaje",
        createdBy: manager1Id,
        sessions: [
          { sessionType: "rodaje", dayOffset: 0, targetDistanceM: 8000 },
          { sessionType: "rodaje", dayOffset: 7, targetDistanceM: 8000 },
        ],
      });

      // Creates 2026-06-01 and 2026-06-08
      await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: "2026-06-01",
      });
      // Creates 2026-06-15 and 2026-06-22
      await repo.assignTemplateToGroup({
        orgId,
        templateId: template.id,
        groupId,
        startDate: "2026-06-15",
      });

      // Known limit (#238): 2026-06-08 plans 2026-06-08 + 2026-06-15, which already exist
      // from the surrounding assignments, so signature-based duplicate detection rejects it.
      await expect(
        repo.assignTemplateToGroup({
          orgId,
          templateId: template.id,
          groupId,
          startDate: "2026-06-08",
        })
      ).rejects.toThrow(TrainingConflictError);
    });

    it("combines template sessions from multiple groups, customized, and free sessions in chronological order", async () => {
      const {
        repo,
        orgId,
        athleteId,
        groupId,
        secondGroupId,
        emptyGroupId,
        seedSession,
      } = getFixture();

      const freeSession = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-07-03T08:00:00.000Z"),
        athleteId,
      });
      const group1Session = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-01T08:00:00.000Z"),
        groupId,
      });
      const customizedSession = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-07-02T08:00:00.000Z"),
        athleteId,
      });
      const group2Session = await seedSession({
        orgId,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-07-04T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      // Group the athlete does not belong to must not appear in their schedule
      await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-07-02T12:00:00.000Z"),
        groupId: emptyGroupId,
      });

      const schedule = await repo.getAthleteSchedule(orgId, athleteId);

      expect(schedule.map((s) => s.id)).toEqual([
        group1Session.id,
        customizedSession.id,
        freeSession.id,
        group2Session.id,
      ]);
      expect(schedule[0].groupId).toBe(groupId);
      expect(schedule[3].groupId).toBe(secondGroupId);
    });

    it("substitutes group session with Customized Session unless the athlete already logged that group session", async () => {
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        secondGroupId,
        seedSession,
        seedSessionLog,
      } = getFixture();

      // Group session A: adapted for athleteId, logged only by secondAthleteId
      const groupSessionA = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-10T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await seedSessionLog(groupSessionA.id, secondAthleteId);

      const customizedForA = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        targetDistanceM: 6000,
        scheduledAt: new Date("2026-07-10T09:00:00.000Z"),
        athleteId,
        customizesSessionId: groupSessionA.id,
      });

      // Group session B: athleteId already has a SessionLog, so it must stay visible
      const groupSessionB = await seedSession({
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-07-11T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await seedSessionLog(groupSessionB.id, athleteId);

      const customizedForB = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-07-11T09:00:00.000Z"),
        athleteId,
        customizesSessionId: groupSessionB.id,
      });

      const athleteSchedule = await repo.getAthleteSchedule(orgId, athleteId);
      expect(athleteSchedule.map((s) => s.id)).toEqual([
        customizedForA.id,
        groupSessionB.id,
        customizedForB.id,
      ]);

      // Teammate in the same group still sees both original group sessions
      const peerSchedule = await repo.getAthleteSchedule(orgId, secondAthleteId);
      expect(peerSchedule.map((s) => s.id)).toEqual([
        groupSessionA.id,
        groupSessionB.id,
      ]);
    });

    it("lists all club sessions (template, customized, free) in chronological order and excludes other clubs", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        secondAthleteId,
        groupId,
        otherOrgGroupId,
        seedSession,
      } = getFixture();

      const freeSession = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-08-03T08:00:00.000Z"),
        athleteId,
      });
      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-08-01T08:00:00.000Z"),
        groupId,
      });
      const customizedSession = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-08-02T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      // Session in another club must never leak into orgId
      await seedSession({
        orgId: otherOrgId,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-08-02T00:00:00.000Z"),
        groupId: otherOrgGroupId,
      });

      const clubSessions = await repo.listClubSessions(orgId);

      expect(clubSessions.map((s) => s.id)).toEqual([
        groupSession.id,
        customizedSession.id,
        freeSession.id,
      ]);
    });

    it("hides customized and free sessions of former or non-athlete members in listClubSessions and restores them when the athlete rejoins", async () => {
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        groupId,
        seedSession,
        removeMember,
        setMemberRole,
      } = getFixture();

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-08-10T08:00:00.000Z"),
        groupId,
      });
      const athleteCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-08-11T08:00:00.000Z"),
        athleteId,
      });
      const athleteFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-08-12T08:00:00.000Z"),
        athleteId,
      });
      const peerFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-08-13T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });

      // After leaving the club, managers lose access to the former member's personal sessions
      await removeMember(orgId, athleteId);
      const afterLeave = await repo.listClubSessions(orgId);
      expect(afterLeave.map((s) => s.id)).toEqual([
        groupSession.id,
        peerFree.id,
      ]);

      // Non-athlete membership (manager) does not expose personal sessions either
      await setMemberRole(orgId, athleteId, "manager");
      const asManager = await repo.listClubSessions(orgId);
      expect(asManager.map((s) => s.id)).toEqual([
        groupSession.id,
        peerFree.id,
      ]);

      // Rejoining as athlete restores visibility to the club's managers
      await setMemberRole(orgId, athleteId, "athlete");
      const afterRejoin = await repo.listClubSessions(orgId);
      expect(afterRejoin.map((s) => s.id)).toEqual([
        groupSession.id,
        athleteCustomized.id,
        athleteFree.id,
        peerFree.id,
      ]);
    });

    it("keeps logged template sessions in getAthleteSchedule after leaving a group or deleting the group", async () => {
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        groupId,
        secondGroupId,
        seedSession,
        seedSessionLog,
        removeAthleteFromGroup,
        deleteGroup,
      } = getFixture();

      const loggedFromLeftGroup = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-08-20T08:00:00.000Z"),
        groupId,
      });
      await seedSessionLog(loggedFromLeftGroup.id, athleteId);

      // Unlogged session in the left group must disappear
      await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-08-21T08:00:00.000Z"),
        groupId,
      });

      const loggedFromDeletedGroup = await seedSession({
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-08-22T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await seedSessionLog(loggedFromDeletedGroup.id, athleteId);

      // Logged only by a teammate in the deleted group must not appear for athleteId
      const peerLoggedFromDeletedGroup = await seedSession({
        orgId,
        origin: "template",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-08-23T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await seedSessionLog(peerLoggedFromDeletedGroup.id, secondAthleteId);

      await removeAthleteFromGroup(groupId, athleteId);
      await deleteGroup(secondGroupId);

      const schedule = await repo.getAthleteSchedule(orgId, athleteId);
      expect(schedule.map((s) => s.id)).toEqual([
        loggedFromLeftGroup.id,
        loggedFromDeletedGroup.id,
      ]);
      expect(schedule[1].groupId).toBeNull();
    });

    it("creates direct and adapted Customized Sessions with club timezone conversion and validates invariants", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        manager1Id,
        athleteId,
        secondAthleteId,
        groupId,
        secondGroupId,
        otherOrgGroupId,
        seedSession,
        seedSessionLog,
        removeMember,
        deleteGroup,
      } = getFixture();

      // Direct Customized Session (customizesSessionId: null)
      const createdIds: string[] = [];
      const direct = await repo.createCustomizedSession(
        {
          orgId,
          athleteId,
          customizesSessionId: null,
          sessionType: "rodaje",
          scheduledAt: "2026-03-29",
          targetDistanceM: 9000,
          targetDurationS: null,
          targetPaceSPerKm: 310,
        },
        async (sessionId) => {
          createdIds.push(sessionId);
        }
      );
      expect(direct).toMatchObject({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        targetDistanceM: 9000,
        targetDurationS: null,
        targetPaceSPerKm: 310,
        scheduledAt: computeScheduledAtUtc("2026-03-29", 0, "Europe/Madrid"),
        groupId: null,
        athleteId,
        sourceTemplateId: null,
        customizesSessionId: null,
      });
      expect(createdIds).toEqual([direct.id]);

      // Group session shared by athleteId and secondAthleteId; only secondAthleteId has logged it
      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-09-01T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await seedSessionLog(groupSession.id, secondAthleteId);

      // Adapting for secondAthleteId fails with SESSION_ALREADY_LOGGED (409)
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId: secondAthleteId,
          customizesSessionId: groupSession.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-01",
          targetDistanceM: 5000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TrainingConflictError &&
          err.code === SESSION_ALREADY_LOGGED
      );

      // Adapting the same group session for athleteId (who has no log) succeeds
      const adapted = await repo.createCustomizedSession({
        orgId,
        athleteId,
        customizesSessionId: groupSession.id,
        sessionType: "rodaje",
        scheduledAt: "2026-09-01",
        targetDistanceM: 6000,
        targetDurationS: null,
        targetPaceSPerKm: null,
      });
      expect(adapted.customizesSessionId).toBe(groupSession.id);
      expect(adapted.groupId).toBeNull();
      expect(adapted.athleteId).toBe(athleteId);

      // Creating a duplicate adaptation for the same (customizesSessionId, athleteId) fails with 409
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId,
          customizesSessionId: groupSession.id,
          sessionType: "cuestas",
          scheduledAt: "2026-09-01",
          targetDistanceM: 4000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TrainingConflictError &&
          err.code === CUSTOMIZED_SESSION_ALREADY_EXISTS
      );

      // Cannot target a manager or non-member (404)
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId: manager1Id,
          customizesSessionId: null,
          sessionType: "rodaje",
          scheduledAt: "2026-09-02",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId: UNKNOWN_ID,
          customizesSessionId: null,
          sessionType: "rodaje",
          scheduledAt: "2026-09-02",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      // Cannot customize a session from another club (404)
      const otherClubSession = await seedSession({
        orgId: otherOrgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-09-02T08:00:00.000Z"),
        groupId: otherOrgGroupId,
      });
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId,
          customizesSessionId: otherClubSession.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-02",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      // Cannot customize a visible free or customized session (400)
      const freeSession = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-09-03T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId,
          customizesSessionId: freeSession.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-03",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Cannot customize a group session when athlete is not in that group (400)
      const groupOnlyForAthlete1 = await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-09-04T08:00:00.000Z"),
        groupId,
      });
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId: secondAthleteId,
          customizesSessionId: groupOnlyForAthlete1.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-04",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Cannot customize an orphan group session whose group was deleted (400)
      await deleteGroup(groupId);
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId,
          customizesSessionId: groupOnlyForAthlete1.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-04",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Customizing a former member's personal session returns 404 (not 400) to avoid leaking existence
      await removeMember(orgId, secondAthleteId);
      await expect(
        repo.createCustomizedSession({
          orgId,
          athleteId,
          customizesSessionId: freeSession.id,
          sessionType: "rodaje",
          scheduledAt: "2026-09-03",
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
        })
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("updates and deletes unlogged template and customized sessions, excluding substituted athletes and preserving child customized sessions", async () => {
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        secondGroupId,
        seedSession,
        deleteGroup,
      } = getFixture();

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetDurationS: 3600,
        targetPaceSPerKm: 360,
        scheduledAt: new Date("2026-10-01T08:00:00.000Z"),
        groupId: secondGroupId,
      });

      // athleteId has a Customized Session substituting groupSession
      const childCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        targetDistanceM: 5000,
        scheduledAt: new Date("2026-10-01T08:00:00.000Z"),
        athleteId,
        customizesSessionId: groupSession.id,
      });

      // Partial update preserves omitted fields, clears explicit null, and excludes substituted athleteId from notification target
      const updateTargets: TrainingSessionMutationTarget[] = [];
      const updatedGroup = await repo.updateManagerSession(
        orgId,
        groupSession.id,
        {
          sessionType: "intervalos",
          targetDistanceM: null,
          scheduledAt: "2026-10-02",
        },
        async (target) => {
          updateTargets.push(target);
        }
      );
      expect(updatedGroup).toMatchObject({
        id: groupSession.id,
        sessionType: "intervalos",
        targetDistanceM: null,
        targetDurationS: 3600,
        targetPaceSPerKm: 360,
        scheduledAt: computeScheduledAtUtc("2026-10-02", 0, "Europe/Madrid"),
      });
      expect(updateTargets).toEqual([
        {
          kind: "group",
          sessionId: groupSession.id,
          groupId: secondGroupId,
          athleteIds: [secondAthleteId],
        },
      ]);

      // Deleting the group session still excludes athleteId from delete notifications,
      // and keeps childCustomized intact with customizesSessionId = null
      const deleteTargets: TrainingSessionMutationTarget[] = [];
      await repo.deleteManagerSession(orgId, groupSession.id, async (target) => {
        deleteTargets.push(target);
      });
      expect(deleteTargets).toEqual([
        {
          kind: "group",
          sessionId: groupSession.id,
          groupId: secondGroupId,
          athleteIds: [secondAthleteId],
        },
      ]);

      const clubSessionsAfterDelete = await repo.listClubSessions(orgId);
      const survivingChild = clubSessionsAfterDelete.find(
        (s) => s.id === childCustomized.id
      );
      expect(survivingChild).toBeDefined();
      expect(survivingChild?.customizesSessionId).toBeNull();

      // Update and delete the customized session
      const customUpdateTargets: TrainingSessionMutationTarget[] = [];
      const updatedCustomized = await repo.updateManagerSession(
        orgId,
        childCustomized.id,
        { targetDistanceM: 7500 },
        async (target) => {
          customUpdateTargets.push(target);
        }
      );
      expect(updatedCustomized.targetDistanceM).toBe(7500);
      expect(customUpdateTargets).toEqual([
        {
          kind: "customized",
          sessionId: childCustomized.id,
          athleteId,
        },
      ]);

      const customDeleteTargets: TrainingSessionMutationTarget[] = [];
      await repo.deleteManagerSession(
        orgId,
        childCustomized.id,
        async (target) => {
          customDeleteTargets.push(target);
        }
      );
      expect(customDeleteTargets).toEqual([
        {
          kind: "customized",
          sessionId: childCustomized.id,
          athleteId,
        },
      ]);
      expect(await repo.listClubSessions(orgId)).toHaveLength(0);

      // Orphan template session (group deleted) yields kind: "group_orphan"
      const orphanSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-10-05T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      await deleteGroup(secondGroupId);

      const orphanTargets: TrainingSessionMutationTarget[] = [];
      await repo.deleteManagerSession(orgId, orphanSession.id, async (target) => {
        orphanTargets.push(target);
      });
      expect(orphanTargets).toEqual([
        {
          kind: "group_orphan",
          sessionId: orphanSession.id,
        },
      ]);
    });

    it("validates merged target metrics on partial updateManagerSession only when a metric field is provided", async () => {
      const { repo, orgId, groupId, seedSession } = getFixture();

      // 10 km · 5:00/km · 50:00 (consistent)
      const session = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetPaceSPerKm: 300,
        targetDurationS: 3000,
        scheduledAt: new Date("2026-10-15T08:00:00.000Z"),
        groupId,
      });

      // Changing only distance to 12 km conflicts with stored 5:00/km + 50:00
      let notified = false;
      await expect(
        repo.updateManagerSession(
          orgId,
          session.id,
          { targetDistanceM: 12000 },
          async () => {
            notified = true;
          }
        )
      ).rejects.toThrow(TrainingValidationError);
      expect(notified).toBe(false);

      // Clearing one metric with explicit null leaves a consistent 2-tuple
      const cleared = await repo.updateManagerSession(orgId, session.id, {
        targetDistanceM: 12000,
        targetDurationS: null,
      });
      expect(cleared).toMatchObject({
        targetDistanceM: 12000,
        targetPaceSPerKm: 300,
        targetDurationS: null,
      });

      // Providing consistent duration again succeeds (12 km · 5:00/km · 60:00)
      const consistent = await repo.updateManagerSession(orgId, session.id, {
        targetDurationS: 3600,
      });
      expect(consistent).toMatchObject({
        targetDistanceM: 12000,
        targetPaceSPerKm: 300,
        targetDurationS: 3600,
      });

      // Legacy/pre-existing inconsistent metrics do not block non-metric edits
      const legacyInconsistent = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 12000,
        targetPaceSPerKm: 300,
        targetDurationS: 3000,
        scheduledAt: new Date("2026-10-16T08:00:00.000Z"),
        groupId,
      });
      const renamedType = await repo.updateManagerSession(
        orgId,
        legacyInconsistent.id,
        { sessionType: "intervalos" }
      );
      expect(renamedType.sessionType).toBe("intervalos");
    });

    it("enforces SESSION_ALREADY_LOGGED (409), 403 on active athlete free sessions, and 404 on former-member or other-club sessions", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        secondAthleteId,
        groupId,
        otherOrgGroupId,
        seedSession,
        seedSessionLog,
        removeMember,
      } = getFixture();

      const loggedGroup = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-11-01T08:00:00.000Z"),
        groupId,
      });
      await seedSessionLog(loggedGroup.id, athleteId);

      const loggedCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-11-02T08:00:00.000Z"),
        athleteId,
      });
      await seedSessionLog(loggedCustomized.id, athleteId);

      const activeFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-11-03T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      const exMemberCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-11-04T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      const otherClubSession = await seedSession({
        orgId: otherOrgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-11-05T08:00:00.000Z"),
        groupId: otherOrgGroupId,
      });

      // Logged template or customized sessions fail with 409 SESSION_ALREADY_LOGGED
      for (const sessionId of [loggedGroup.id, loggedCustomized.id]) {
        await expect(
          repo.updateManagerSession(orgId, sessionId, { sessionType: "cuestas" })
        ).rejects.toSatisfy(
          (err: unknown) =>
            err instanceof TrainingConflictError &&
            err.code === SESSION_ALREADY_LOGGED
        );
        await expect(
          repo.deleteManagerSession(orgId, sessionId)
        ).rejects.toSatisfy(
          (err: unknown) =>
            err instanceof TrainingConflictError &&
            err.code === SESSION_ALREADY_LOGGED
        );
      }

      // Active athlete's Free Session returns 403 Forbidden (Manager can see it, cannot write it)
      await expect(
        repo.updateManagerSession(orgId, activeFree.id, { sessionType: "rodaje" })
      ).rejects.toThrow(TrainingForbiddenError);
      await expect(
        repo.deleteManagerSession(orgId, activeFree.id)
      ).rejects.toThrow(TrainingForbiddenError);

      // Once secondAthleteId leaves the club, both their Free and Customized Sessions return 404
      await removeMember(orgId, secondAthleteId);
      await expect(
        repo.updateManagerSession(orgId, activeFree.id, { sessionType: "rodaje" })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.deleteManagerSession(orgId, activeFree.id)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.updateManagerSession(orgId, exMemberCustomized.id, {
          sessionType: "rodaje",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.deleteManagerSession(orgId, exMemberCustomized.id)
      ).rejects.toThrow(TrainingNotFoundError);

      // Another club's session returns 404
      await expect(
        repo.updateManagerSession(orgId, otherClubSession.id, {
          sessionType: "cuestas",
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.deleteManagerSession(orgId, otherClubSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("blocks deleting a session linked to an uncancelled Event (409 SESSION_LINKED_TO_EVENT) while allowing updates and deletes when only cancelled Events exist", async () => {
      const { repo, orgId, groupId, seedSession, seedLinkedEvent } =
        getFixture();

      const linkedToActiveEvent = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        scheduledAt: new Date("2026-11-10T08:00:00.000Z"),
        groupId,
      });
      await seedLinkedEvent(orgId, linkedToActiveEvent.id, null);

      // Deleting while linked to an uncancelled Event fails with 409 SESSION_LINKED_TO_EVENT
      let notifiedOnBlockedDelete = false;
      await expect(
        repo.deleteManagerSession(orgId, linkedToActiveEvent.id, async () => {
          notifiedOnBlockedDelete = true;
        })
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TrainingConflictError &&
          err.code === SESSION_LINKED_TO_EVENT
      );
      expect(notifiedOnBlockedDelete).toBe(false);

      // Updating the same session is still allowed
      const updated = await repo.updateManagerSession(
        orgId,
        linkedToActiveEvent.id,
        { sessionType: "intervalos" }
      );
      expect(updated.sessionType).toBe("intervalos");

      // A session linked only to a cancelled Event can be deleted
      const linkedToCancelledEvent = await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-11-11T08:00:00.000Z"),
        groupId,
      });
      await seedLinkedEvent(
        orgId,
        linkedToCancelledEvent.id,
        new Date("2026-11-09T12:00:00.000Z")
      );
      await repo.deleteManagerSession(orgId, linkedToCancelledEvent.id);

      const remainingIds = (await repo.listClubSessions(orgId)).map((s) => s.id);
      expect(remainingIds).toContain(linkedToActiveEvent.id);
      expect(remainingIds).not.toContain(linkedToCancelledEvent.id);
    });

    it("rolls back createCustomizedSession, updateManagerSession, and deleteManagerSession when callbacks throw", async () => {
      const { repo, orgId, athleteId, groupId, seedSession } = getFixture();

      await expect(
        repo.createCustomizedSession(
          {
            orgId,
            athleteId,
            customizesSessionId: null,
            sessionType: "rodaje",
            scheduledAt: "2026-12-01",
            targetDistanceM: 5000,
            targetDurationS: null,
            targetPaceSPerKm: null,
          },
          async () => {
            throw new Error("Rollback create customized");
          }
        )
      ).rejects.toThrow("Rollback create customized");
      expect(await repo.listClubSessions(orgId)).toHaveLength(0);

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        targetDistanceM: 8000,
        scheduledAt: new Date("2026-12-02T08:00:00.000Z"),
        groupId,
      });
      const childCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        targetDistanceM: 4000,
        scheduledAt: new Date("2026-12-02T08:00:00.000Z"),
        athleteId,
        customizesSessionId: groupSession.id,
      });

      await expect(
        repo.updateManagerSession(
          orgId,
          groupSession.id,
          { sessionType: "cuestas" },
          async () => {
            throw new Error("Rollback update session");
          }
        )
      ).rejects.toThrow("Rollback update session");

      await expect(
        repo.deleteManagerSession(orgId, groupSession.id, async () => {
          throw new Error("Rollback delete session");
        })
      ).rejects.toThrow("Rollback delete session");

      const sessions = await repo.listClubSessions(orgId);
      const stillGroup = sessions.find((s) => s.id === groupSession.id);
      const stillChild = sessions.find((s) => s.id === childCustomized.id);
      expect(stillGroup?.sessionType).toBe("rodaje");
      expect(stillChild?.customizesSessionId).toBe(groupSession.id);
    });

    it("creates, updates (preserving omitted fields and clearing explicit null), and deletes an athlete's own Free Session including when logged", async () => {
      const { repo, orgId, athleteId, seedSessionLog } = getFixture();

      const created = await repo.createFreeSession({
        orgId: orgId.toUpperCase(),
        athleteId: athleteId.toUpperCase(),
        sessionType: "rodaje",
        scheduledAt: "2026-06-15",
        targetDistanceM: 10000,
        targetDurationS: 3600,
        targetPaceSPerKm: 360,
      });

      expect(created).toMatchObject({
        orgId,
        origin: "free",
        sessionType: "rodaje",
        targetDistanceM: 10000,
        targetDurationS: 3600,
        targetPaceSPerKm: 360,
        groupId: null,
        athleteId,
        sourceTemplateId: null,
        customizesSessionId: null,
      });
      expect(created.scheduledAt).toEqual(
        computeScheduledAtUtc("2026-06-15", 0, "Europe/Madrid")
      );

      // Partial update preserves omitted targets and clears explicit null
      const updated = await repo.updateFreeSession(orgId, athleteId, created.id, {
        sessionType: "fartlek",
        scheduledAt: "2026-06-18",
        targetPaceSPerKm: null,
      });
      expect(updated.sessionType).toBe("fartlek");
      expect(updated.scheduledAt).toEqual(
        computeScheduledAtUtc("2026-06-18", 0, "Europe/Madrid")
      );
      expect(updated.targetDistanceM).toBe(10000);
      expect(updated.targetDurationS).toBe(3600);
      expect(updated.targetPaceSPerKm).toBeNull();

      // Athlete can still update and delete their own Free Session even after logging metrics
      await seedSessionLog(created.id, athleteId);
      const updatedAfterLog = await repo.updateFreeSession(
        orgId,
        athleteId,
        created.id,
        { targetDistanceM: 12000, targetDurationS: 3600, targetPaceSPerKm: 300 }
      );
      expect(updatedAfterLog.targetDistanceM).toBe(12000);
      expect(updatedAfterLog.targetPaceSPerKm).toBe(300);

      await repo.deleteFreeSession(orgId, athleteId, created.id);
      expect(
        (await repo.getAthleteSchedule(orgId, athleteId)).map((s) => s.id)
      ).not.toContain(created.id);

      // Deleting a second time returns 404 NotFound
      await expect(
        repo.deleteFreeSession(orgId, athleteId, created.id)
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("rejects inconsistent metrics on createFreeSession and merged inconsistent metrics on partial updateFreeSession", async () => {
      const { repo, orgId, athleteId } = getFixture();

      await expect(
        repo.createFreeSession({
          orgId,
          athleteId,
          sessionType: "rodaje",
          scheduledAt: "2026-06-20",
          targetDistanceM: 10000,
          targetDurationS: 7200,
          targetPaceSPerKm: 360,
        })
      ).rejects.toThrow(TrainingValidationError);

      const created = await repo.createFreeSession({
        orgId,
        athleteId,
        sessionType: "rodaje",
        scheduledAt: "2026-06-20",
        targetDistanceM: 10000,
        targetDurationS: 3600,
        targetPaceSPerKm: 360,
      });

      // Changing only distance breaks coherence with persisted pace=360 and duration=3600
      await expect(
        repo.updateFreeSession(orgId, athleteId, created.id, {
          targetDistanceM: 5000,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Clearing one of the three targets makes the remaining pair valid
      const cleared = await repo.updateFreeSession(orgId, athleteId, created.id, {
        targetDistanceM: 5000,
        targetDurationS: null,
      });
      expect(cleared.targetDistanceM).toBe(5000);
      expect(cleared.targetDurationS).toBeNull();
      expect(cleared.targetPaceSPerKm).toBe(360);
    });

    it("enforces 403/404 ownership and visibility boundaries for Free Session writes (#2, #68)", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        secondAthleteId,
        groupId,
        emptyGroupId,
        otherOrgGroupId,
        seedSession,
        seedSessionLog,
      } = getFixture();

      // Visible sessions that are NOT free -> 403 Forbidden
      const ownGroupTemplate = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-06-22T08:00:00.000Z"),
        groupId,
      });
      const loggedOrphanTemplate = await seedSession({
        orgId,
        origin: "template",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-06-23T08:00:00.000Z"),
        groupId: emptyGroupId,
      });
      await seedSessionLog(loggedOrphanTemplate.id, athleteId);
      const ownCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-06-24T08:00:00.000Z"),
        athleteId,
      });

      for (const visibleNonFree of [
        ownGroupTemplate.id,
        loggedOrphanTemplate.id,
        ownCustomized.id,
      ]) {
        await expect(
          repo.updateFreeSession(orgId, athleteId, visibleNonFree, {
            sessionType: "fartlek",
          })
        ).rejects.toThrow(TrainingForbiddenError);
        await expect(
          repo.deleteFreeSession(orgId, athleteId, visibleNonFree)
        ).rejects.toThrow(TrainingForbiddenError);
      }

      // Non-visible sessions -> 404 NotFound (other athlete's free/customized, unjoined group, other club, missing)
      const otherAthleteFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-06-25T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      const otherAthleteCustomized = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-06-25T09:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      const unjoinedGroupTemplate = await seedSession({
        orgId,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-06-26T08:00:00.000Z"),
        groupId: emptyGroupId,
      });
      const otherClubFree = await seedSession({
        orgId: otherOrgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-06-27T08:00:00.000Z"),
        athleteId,
      });
      const otherClubTemplate = await seedSession({
        orgId: otherOrgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-06-28T08:00:00.000Z"),
        groupId: otherOrgGroupId,
      });

      for (const hiddenId of [
        otherAthleteFree.id,
        otherAthleteCustomized.id,
        unjoinedGroupTemplate.id,
        otherClubFree.id,
        otherClubTemplate.id,
        UNKNOWN_ID,
        "not-a-uuid",
      ]) {
        await expect(
          repo.updateFreeSession(orgId, athleteId, hiddenId, {
            sessionType: "fartlek",
          })
        ).rejects.toThrow(TrainingNotFoundError);
        await expect(
          repo.deleteFreeSession(orgId, athleteId, hiddenId)
        ).rejects.toThrow(TrainingNotFoundError);
      }
    });

    it("creates SessionLogs on template, customized, and free sessions respecting health consent and inline consent grant", async () => {
      const {
        repo,
        orgId,
        athleteId,
        groupId,
        seedSession,
        setHealthConsent,
        hasHealthConsent,
        countHealthConsentAudits,
        getSessionLog,
      } = getFixture();

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-01T08:00:00.000Z"),
        groupId,
      });
      const customizedSession = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-07-02T08:00:00.000Z"),
        athleteId,
      });
      const freeSession = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-07-03T08:00:00.000Z"),
        athleteId,
      });

      // Without health consent: rpe or cardiac metrics are rejected with HEALTH_CONSENT_REQUIRED
      await setHealthConsent(athleteId, null);
      for (const healthPayload of [
        {
          completed: true,
          rpe: 7 as const,
          distanceM: 10000,
          durationS: 3000,
          extra: null,
        },
        {
          completed: true,
          rpe: null,
          distanceM: 10000,
          durationS: 3000,
          extra: { avg_heart_rate_bpm: 150 },
        },
        {
          completed: false,
          rpe: null,
          distanceM: 3000,
          durationS: 900,
          extra: { incompletion_reason: "equipment_issue" as const, max_heart_rate_bpm: 175 },
        },
      ]) {
        const err = await repo
          .createSessionLog({
            orgId,
            sessionId: groupSession.id,
            athleteId,
            ...healthPayload,
          })
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(HealthConsentRequiredError);
        expect((err as HealthConsentRequiredError).code).toBe(
          HEALTH_CONSENT_REQUIRED
        );
      }
      expect(await getSessionLog(groupSession.id, athleteId)).toBeNull();

      // Without health consent: non-health completed and incomplete logs succeed
      const nonHealthLog = await repo.createSessionLog({
        orgId,
        sessionId: groupSession.id,
        athleteId,
        completed: true,
        rpe: null,
        distanceM: 10000,
        durationS: 3000,
        performedAt: "2026-07-01",
        extra: null,
      });
      expect(nonHealthLog.rpe).toBeNull();
      expect(nonHealthLog.distanceM).toBe(10000);
      expect(nonHealthLog.durationS).toBe(3000);
      expect(nonHealthLog.performedAt).toEqual(
        computeScheduledAtUtc("2026-07-01", 0, "Europe/Madrid")
      );

      const incompleteLog = await repo.createSessionLog({
        orgId,
        sessionId: customizedSession.id,
        athleteId,
        completed: false,
        rpe: null,
        distanceM: null,
        durationS: null,
        performedAt: "2026-07-02T09:15:00Z",
        extra: { incompletion_reason: "time_constraints" },
      });
      expect(incompleteLog.completed).toBe(false);
      expect(incompleteLog.rpe).toBeNull();
      expect(incompleteLog.extra).toEqual({
        incompletion_reason: "time_constraints",
      });
      expect(incompleteLog.performedAt).toEqual(
        new Date("2026-07-02T09:15:00.000Z")
      );

      // Inline grantHealthConsent grants consent atomically (with audit_log) and saves RPE + cardiac metrics
      expect(await hasHealthConsent(athleteId)).toBe(false);
      expect(await countHealthConsentAudits(athleteId)).toBe(0);

      const healthLog = await repo.createSessionLog({
        orgId,
        sessionId: freeSession.id,
        athleteId,
        completed: true,
        rpe: 8,
        distanceM: 12000,
        durationS: 3600,
        extra: { avg_heart_rate_bpm: 155, max_heart_rate_bpm: 182 },
        grantHealthConsent: true,
      });
      expect(healthLog.rpe).toBe(8);
      expect(healthLog.extra).toEqual({
        avg_heart_rate_bpm: 155,
        max_heart_rate_bpm: 182,
      });
      expect(await hasHealthConsent(athleteId)).toBe(true);
      expect(await countHealthConsentAudits(athleteId)).toBe(1);

      // Subsequent grantHealthConsent when already consented at current version is idempotent (no duplicate audit row)
      const secondFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-04T08:00:00.000Z"),
        athleteId,
      });
      await repo.createSessionLog({
        orgId,
        sessionId: secondFree.id,
        athleteId,
        completed: true,
        rpe: 5,
        distanceM: 6000,
        durationS: 1800,
        extra: null,
        grantHealthConsent: true,
      });
      expect(await countHealthConsentAudits(athleteId)).toBe(1);
    });

    it("rejects duplicate SessionLogs, substituted template sessions, and unauthorized/other-club targets", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        secondAthleteId,
        groupId,
        emptyGroupId,
        otherOrgGroupId,
        seedSession,
        hasHealthConsent,
      } = getFixture();

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-05T08:00:00.000Z"),
        groupId,
      });
      await repo.createSessionLog({
        orgId,
        sessionId: groupSession.id,
        athleteId,
        completed: true,
        rpe: null,
        distanceM: 5000,
        durationS: 1500,
        extra: null,
      });

      // Duplicate SessionLog -> 409 SESSION_LOG_ALREADY_EXISTS (#238 row 11)
      const dupErr = await repo
        .createSessionLog({
          orgId,
          sessionId: groupSession.id,
          athleteId,
          completed: true,
          rpe: null,
          distanceM: 5000,
          durationS: 1500,
          extra: null,
          grantHealthConsent: true,
        })
        .catch((e: unknown) => e);
      expect(dupErr).toBeInstanceOf(TrainingConflictError);
      expect((dupErr as TrainingConflictError).code).toBe(
        SESSION_LOG_ALREADY_EXISTS
      );
      expect(await hasHealthConsent(athleteId)).toBe(false);

      // Substituted group session -> 409 SESSION_SUBSTITUTED
      const substitutedGroup = await seedSession({
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-07-06T08:00:00.000Z"),
        groupId,
      });
      await seedSession({
        orgId,
        origin: "customized",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-06T08:00:00.000Z"),
        athleteId,
        customizesSessionId: substitutedGroup.id,
      });
      const subErr = await repo
        .createSessionLog({
          orgId,
          sessionId: substitutedGroup.id,
          athleteId,
          completed: true,
          rpe: null,
          distanceM: null,
          durationS: null,
          extra: null,
        })
        .catch((e: unknown) => e);
      expect(subErr).toBeInstanceOf(TrainingConflictError);
      expect((subErr as TrainingConflictError).code).toBe(SESSION_SUBSTITUTED);

      // Hidden / non-recipient targets -> 404 NotFound (and must not grant consent)
      const otherAthleteFree = await seedSession({
        orgId,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-07T08:00:00.000Z"),
        athleteId: secondAthleteId,
      });
      const unjoinedGroupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-08T08:00:00.000Z"),
        groupId: emptyGroupId,
      });
      const otherClubSession = await seedSession({
        orgId: otherOrgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-09T08:00:00.000Z"),
        groupId: otherOrgGroupId,
      });
      const orphanGroupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-07-10T08:00:00.000Z"),
        groupId: null,
      });

      for (const hiddenId of [
        otherAthleteFree.id,
        unjoinedGroupSession.id,
        otherClubSession.id,
        orphanGroupSession.id,
        UNKNOWN_ID,
        "not-a-uuid",
      ]) {
        await expect(
          repo.createSessionLog({
            orgId,
            sessionId: hiddenId,
            athleteId,
            completed: true,
            rpe: 5,
            distanceM: null,
            durationS: null,
            extra: null,
            grantHealthConsent: true,
          })
        ).rejects.toThrow(TrainingNotFoundError);
      }
      expect(await hasHealthConsent(athleteId)).toBe(false);
    });

    it("updates and deletes SessionLogs preserving omitted fields, enforcing merged invariants and health consent, and rolling back on callback failure", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        secondAthleteId,
        groupId,
        seedSession,
        setHealthConsent,
        hasHealthConsent,
        getSessionLog,
        removeAthleteFromGroup,
      } = getFixture();

      await setHealthConsent(athleteId, new Date());

      const groupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "tirada_larga",
        scheduledAt: new Date("2026-07-12T08:00:00.000Z"),
        groupId,
      });

      const created = await repo.createSessionLog({
        orgId,
        sessionId: groupSession.id,
        athleteId,
        completed: true,
        rpe: 7,
        distanceM: 18000,
        durationS: 5400,
        extra: { avg_heart_rate_bpm: 148, max_heart_rate_bpm: 172 },
      });

      // Partial update preserves omitted fields and clears explicit null
      const edited = await repo.updateSessionLog(orgId, athleteId, groupSession.id, {
        distanceM: 20000,
        durationS: null,
      });
      expect(edited.id).toBe(created.id);
      expect(edited.completed).toBe(true);
      expect(edited.rpe).toBe(7);
      expect(edited.distanceM).toBe(20000);
      expect(edited.durationS).toBeNull();
      expect(edited.extra).toEqual({
        avg_heart_rate_bpm: 148,
        max_heart_rate_bpm: 172,
      });

      // Merged invariant: switching to completed=false without clearing rpe is rejected
      await expect(
        repo.updateSessionLog(orgId, athleteId, groupSession.id, {
          completed: false,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Explicitly clearing rpe when switching to completed=false succeeds
      const switchedIncomplete = await repo.updateSessionLog(
        orgId,
        athleteId,
        groupSession.id,
        {
          completed: false,
          rpe: null,
          extra: { incompletion_reason: "route_unavailable" },
        }
      );
      expect(switchedIncomplete.completed).toBe(false);
      expect(switchedIncomplete.rpe).toBeNull();
      expect(switchedIncomplete.extra).toEqual({
        incompletion_reason: "route_unavailable",
      });

      // Merged invariant: switching back to completed=true while incompletion_reason remains is rejected
      await expect(
        repo.updateSessionLog(orgId, athleteId, groupSession.id, {
          completed: true,
        })
      ).rejects.toThrow(TrainingValidationError);

      // Withdraw health consent: non-health edit succeeds, health edit fails with HEALTH_CONSENT_REQUIRED
      await setHealthConsent(athleteId, null);
      const nonHealthEdit = await repo.updateSessionLog(
        orgId,
        athleteId,
        groupSession.id,
        {
          completed: true,
          extra: {},
        }
      );
      expect(nonHealthEdit.completed).toBe(true);
      expect(nonHealthEdit.extra).toBeNull();

      await expect(
        repo.updateSessionLog(orgId, athleteId, groupSession.id, {
          rpe: 6,
        })
      ).rejects.toThrow(HealthConsentRequiredError);

      await expect(
        repo.updateSessionLog(orgId, athleteId, groupSession.id, {
          extra: { avg_heart_rate_bpm: 140 },
        })
      ).rejects.toThrow(HealthConsentRequiredError);

      // Inline consent grant on update succeeds
      const reconsented = await repo.updateSessionLog(
        orgId,
        athleteId,
        groupSession.id,
        {
          rpe: 6,
          grantHealthConsent: true,
        }
      );
      expect(reconsented.rpe).toBe(6);
      expect(await hasHealthConsent(athleteId)).toBe(true);

      // Athlete can still edit/delete their own existing log on a template session after leaving the group (still same club)
      await removeAthleteFromGroup(groupId, athleteId);
      const editedAfterGroupRemoval = await repo.updateSessionLog(
        orgId,
        athleteId,
        groupSession.id,
        { distanceM: 21097 }
      );
      expect(editedAfterGroupRemoval.distanceM).toBe(21097);

      // Other athlete or other orgId -> 404
      await expect(
        repo.updateSessionLog(orgId, secondAthleteId, groupSession.id, {
          distanceM: 1000,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.updateSessionLog(otherOrgId, athleteId, groupSession.id, {
          distanceM: 1000,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.deleteSessionLog(orgId, secondAthleteId, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.deleteSessionLog(otherOrgId, athleteId, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);

      // Callback failure rolls back update and delete
      await expect(
        repo.updateSessionLog(
          orgId,
          athleteId,
          groupSession.id,
          { distanceM: 9999 },
          async () => {
            throw new Error("afterWrite failed");
          }
        )
      ).rejects.toThrow("afterWrite failed");
      expect((await getSessionLog(groupSession.id, athleteId))?.distanceM).toBe(
        21097
      );

      await expect(
        repo.deleteSessionLog(orgId, athleteId, groupSession.id, async () => {
          throw new Error("afterDelete failed");
        })
      ).rejects.toThrow("afterDelete failed");
      expect(await getSessionLog(groupSession.id, athleteId)).not.toBeNull();

      // Delete succeeds and second delete throws 404
      await repo.deleteSessionLog(orgId, athleteId, groupSession.id);
      expect(await getSessionLog(groupSession.id, athleteId)).toBeNull();
      await expect(
        repo.deleteSessionLog(orgId, athleteId, groupSession.id)
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("creates Free Session + SessionLog atomically in one step and rolls back completely on consent error or callback failure", async () => {
      const {
        repo,
        orgId,
        athleteId,
        setHealthConsent,
        hasHealthConsent,
        countHealthConsentAudits,
        getSessionLog,
      } = getFixture();

      await setHealthConsent(athleteId, null);

      // Rejected by HEALTH_CONSENT_REQUIRED -> no orphaned Free Session created
      const beforeSchedule = await repo.getAthleteSchedule(orgId, athleteId);
      await expect(
        repo.createFreeSessionWithLog({
          orgId,
          athleteId,
          session: {
            sessionType: "rodaje",
            scheduledAt: "2026-07-15",
            targetDistanceM: 10000,
            targetDurationS: 3000,
            targetPaceSPerKm: 300,
          },
          log: {
            completed: true,
            rpe: 7,
            distanceM: 10000,
            durationS: 3000,
            extra: null,
          },
        })
      ).rejects.toThrow(HealthConsentRequiredError);
      expect(await repo.getAthleteSchedule(orgId, athleteId)).toHaveLength(
        beforeSchedule.length
      );

      // Non-health one-step free session succeeds without consent and defaults performedAt to session.scheduledAt
      const nonHealth = await repo.createFreeSessionWithLog({
        orgId,
        athleteId,
        session: {
          sessionType: "cuestas",
          scheduledAt: "2026-07-16",
          targetDistanceM: 6000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        },
        log: {
          completed: true,
          rpe: null,
          distanceM: 6200,
          durationS: 2100,
          extra: null,
        },
      });
      expect(nonHealth.session.origin).toBe("free");
      expect(nonHealth.session.athleteId).toBe(athleteId);
      expect(nonHealth.log.sessionId).toBe(nonHealth.session.id);
      expect(nonHealth.log.performedAt).toEqual(nonHealth.session.scheduledAt);
      expect(await getSessionLog(nonHealth.session.id, athleteId)).toEqual(
        nonHealth.log
      );

      // Callback failure rolls back Free Session, SessionLog, and inline consent grant
      const scheduleBeforeRollback = await repo.getAthleteSchedule(
        orgId,
        athleteId
      );
      await expect(
        repo.createFreeSessionWithLog(
          {
            orgId,
            athleteId,
            session: {
              sessionType: "intervalos",
              scheduledAt: "2026-07-17",
              targetDistanceM: 8000,
              targetDurationS: null,
              targetPaceSPerKm: null,
            },
            log: {
              completed: true,
              rpe: 9,
              distanceM: 8000,
              durationS: 2400,
              extra: { avg_heart_rate_bpm: 168 },
              grantHealthConsent: true,
            },
          },
          async () => {
            throw new Error("one-step rollback");
          }
        )
      ).rejects.toThrow("one-step rollback");

      expect(await repo.getAthleteSchedule(orgId, athleteId)).toHaveLength(
        scheduleBeforeRollback.length
      );
      expect(await hasHealthConsent(athleteId)).toBe(false);
      expect(await countHealthConsentAudits(athleteId)).toBe(0);

      // Inline consent grant commits Free Session + SessionLog + consent atomically
      const withConsent = await repo.createFreeSessionWithLog({
        orgId,
        athleteId,
        session: {
          sessionType: "fartlek",
          scheduledAt: "2026-07-18",
          targetDistanceM: 9000,
          targetDurationS: 2700,
          targetPaceSPerKm: 300,
        },
        log: {
          completed: true,
          rpe: 8,
          distanceM: 9100,
          durationS: 2730,
          performedAt: "2026-07-18T18:30:00Z",
          extra: { avg_heart_rate_bpm: 160, max_heart_rate_bpm: 185 },
          grantHealthConsent: true,
        },
      });
      expect(withConsent.log.rpe).toBe(8);
      expect(withConsent.log.performedAt).toEqual(
        new Date("2026-07-18T18:30:00.000Z")
      );
      expect(await hasHealthConsent(athleteId)).toBe(true);
      expect(await countHealthConsentAudits(athleteId)).toBe(1);
    });
  });

  describe(`TrainingRepository contract (${name}): SessionLog reads and findManagerIds (#143)`, () => {
    async function seedReadScenario() {
      const fixture = getFixture();
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        groupId,
        secondGroupId,
        seedSession,
        setHealthConsent,
      } = fixture;

      await setHealthConsent(athleteId, new Date("2026-07-01T00:00:00.000Z"));
      await setHealthConsent(
        secondAthleteId,
        new Date("2026-07-01T00:00:00.000Z")
      );

      // Shared group session (secondGroupId contains both athleteId and secondAthleteId)
      const sharedGroupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "intervalos",
        scheduledAt: new Date("2026-08-01T08:00:00.000Z"),
        groupId: secondGroupId,
      });
      // Group session only for athleteId (groupId contains only athleteId)
      const soloGroupSession = await seedSession({
        orgId,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-08-02T08:00:00.000Z"),
        groupId,
      });
      const freeSession = await seedSession({
        orgId,
        origin: "free",
        sessionType: "fartlek",
        scheduledAt: new Date("2026-08-03T08:00:00.000Z"),
        athleteId,
      });
      const customizedSession = await seedSession({
        orgId,
        origin: "customized",
        sessionType: "cuestas",
        scheduledAt: new Date("2026-08-04T08:00:00.000Z"),
        athleteId,
      });

      const ath1SharedLog = await repo.createSessionLog({
        orgId,
        sessionId: sharedGroupSession.id,
        athleteId,
        completed: true,
        rpe: 8,
        distanceM: 10000,
        durationS: 3000,
        performedAt: "2026-08-01T10:00:00.000Z",
        extra: null,
      });
      const ath2SharedLog = await repo.createSessionLog({
        orgId,
        sessionId: sharedGroupSession.id,
        athleteId: secondAthleteId,
        completed: true,
        rpe: null,
        distanceM: 9000,
        durationS: 2800,
        performedAt: "2026-08-01T11:00:00.000Z",
        extra: null,
      });
      const ath1FreeLog = await repo.createSessionLog({
        orgId,
        sessionId: freeSession.id,
        athleteId,
        completed: true,
        rpe: 7,
        distanceM: 8000,
        durationS: 2400,
        performedAt: "2026-08-03T09:00:00.000Z",
        extra: null,
      });
      const ath1CustomizedLog = await repo.createSessionLog({
        orgId,
        sessionId: customizedSession.id,
        athleteId,
        completed: true,
        rpe: 6,
        distanceM: 7000,
        durationS: 2200,
        performedAt: "2026-08-04T09:00:00.000Z",
        extra: null,
      });

      return {
        ...fixture,
        sharedGroupSession,
        soloGroupSession,
        freeSession,
        customizedSession,
        ath1SharedLog,
        ath2SharedLog,
        ath1FreeLog,
        ath1CustomizedLog,
      };
    }

    it("returns all club manager IDs sorted and excludes athletes and other clubs", async () => {
      const { repo, orgId, otherOrgId, manager1Id, manager2Id } = getFixture();

      const managers = await repo.findManagerIds(orgId);
      expect(managers).toEqual([manager1Id, manager2Id].sort());
      expect(await repo.findManagerIds(otherOrgId)).toEqual([]);
    });

    it("allows a Manager to read single free, customized, and template SessionLogs with afterRead callbacks", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        manager1Id,
        athleteId,
        secondAthleteId,
        sharedGroupSession,
        soloGroupSession,
        freeSession,
        customizedSession,
        ath1FreeLog,
        ath1CustomizedLog,
      } = await seedReadScenario();

      const seenInCallback: string[][] = [];
      const mgrFree = await repo.getSessionLogForManager(
        { orgId, sessionId: freeSession.id },
        async (logs) => {
          seenInCallback.push(logs.map((l) => l.id));
        }
      );
      expect(mgrFree).toEqual(ath1FreeLog);
      expect(seenInCallback).toEqual([[ath1FreeLog.id]]);

      const noopAfterRead = async () => {};
      const mgrCustomized = await repo.getSessionLogForManager(
        {
          orgId,
          sessionId: customizedSession.id,
        },
        noopAfterRead
      );
      expect(mgrCustomized).toEqual(ath1CustomizedLog);

      // Mismatched athleteId on free or customized session -> 404
      await expect(
        repo.getSessionLogForManager(
          {
            orgId,
            sessionId: customizedSession.id,
            athleteId: secondAthleteId,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForManager(
          {
            orgId,
            sessionId: freeSession.id,
            athleteId: secondAthleteId,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);

      // Template session without athleteId -> 400 validation error
      await expect(
        repo.getSessionLogForManager(
          { orgId, sessionId: sharedGroupSession.id },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingValidationError);

      // Unlogged template session for active athlete -> null and afterRead([])
      seenInCallback.length = 0;
      const mgrUnlogged = await repo.getSessionLogForManager(
        { orgId, sessionId: soloGroupSession.id, athleteId },
        async (logs) => {
          seenInCallback.push(logs.map((l) => l.id));
        }
      );
      expect(mgrUnlogged).toBeNull();
      expect(seenInCallback).toEqual([[]]);

      // Non-athlete target (e.g. manager) or wrong org -> 404
      await expect(
        repo.getSessionLogForManager(
          {
            orgId,
            sessionId: sharedGroupSession.id,
            athleteId: manager1Id,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForManager(
          {
            orgId: otherOrgId,
            sessionId: freeSession.id,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
    });

    it("lists SessionLogs per session and per athlete for a Manager ordered by performedAt desc, id asc and respects limit", async () => {
      const {
        repo,
        orgId,
        athleteId,
        sharedGroupSession,
        customizedSession,
        ath1SharedLog,
        ath2SharedLog,
        ath1FreeLog,
        ath1CustomizedLog,
      } = await seedReadScenario();

      const noopAfterRead = async () => {};
      expect(
        (
          await repo.listSessionLogsForSessionForManager(
            {
              orgId,
              sessionId: customizedSession.id,
            },
            noopAfterRead
          )
        ).map((l) => l.id)
      ).toEqual([ath1CustomizedLog.id]);

      const seenInCallback: string[][] = [];
      const forSession = await repo.listSessionLogsForSessionForManager(
        { orgId, sessionId: sharedGroupSession.id },
        async (logs) => {
          seenInCallback.push(logs.map((l) => l.id));
        }
      );
      expect(forSession.map((l) => l.id)).toEqual([
        ath2SharedLog.id,
        ath1SharedLog.id,
      ]);
      expect(seenInCallback).toEqual([[ath2SharedLog.id, ath1SharedLog.id]]);

      // Limit caps returned logs and afterRead callback rows identically
      seenInCallback.length = 0;
      const limitedForSession = await repo.listSessionLogsForSessionForManager(
        { orgId, sessionId: sharedGroupSession.id, limit: 1 },
        async (logs) => {
          seenInCallback.push(logs.map((l) => l.id));
        }
      );
      expect(limitedForSession.map((l) => l.id)).toEqual([ath2SharedLog.id]);
      expect(seenInCallback).toEqual([[ath2SharedLog.id]]);

      seenInCallback.length = 0;
      const forAthlete = await repo.listAthleteSessionLogsForManager(
        { orgId, athleteId },
        async (logs) => {
          seenInCallback.push(logs.map((l) => l.id));
        }
      );
      expect(forAthlete.map((l) => l.id)).toEqual([
        ath1CustomizedLog.id,
        ath1FreeLog.id,
        ath1SharedLog.id,
      ]);
      expect(seenInCallback).toEqual([
        [ath1CustomizedLog.id, ath1FreeLog.id, ath1SharedLog.id],
      ]);

      const limitedForAthlete = await repo.listAthleteSessionLogsForManager(
        {
          orgId,
          athleteId,
          limit: 2,
        },
        noopAfterRead
      );
      expect(limitedForAthlete.map((l) => l.id)).toEqual([
        ath1CustomizedLog.id,
        ath1FreeLog.id,
      ]);
    });

    it("allows an Athlete to read own logged and unlogged SessionLogs and preserves access after leaving a group", async () => {
      const {
        repo,
        orgId,
        athleteId,
        secondAthleteId,
        secondGroupId,
        sharedGroupSession,
        soloGroupSession,
        freeSession,
        customizedSession,
        ath1SharedLog,
        ath1FreeLog,
        ath1CustomizedLog,
        removeAthleteFromGroup,
      } = await seedReadScenario();

      expect(
        await repo.getSessionLogForAthlete({
          orgId,
          athleteId,
          sessionId: freeSession.id,
        })
      ).toEqual(ath1FreeLog);
      expect(
        await repo.getSessionLogForAthlete({
          orgId,
          athleteId,
          sessionId: customizedSession.id,
        })
      ).toEqual(ath1CustomizedLog);
      expect(
        await repo.getSessionLogForAthlete({
          orgId,
          athleteId,
          sessionId: soloGroupSession.id,
        })
      ).toBeNull();

      // Peer's free/customized/non-member template sessions -> 404
      await expect(
        repo.getSessionLogForAthlete({
          orgId,
          athleteId: secondAthleteId,
          sessionId: freeSession.id,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForAthlete({
          orgId,
          athleteId: secondAthleteId,
          sessionId: customizedSession.id,
        })
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForAthlete({
          orgId,
          athleteId: secondAthleteId,
          sessionId: soloGroupSession.id,
        })
      ).rejects.toThrow(TrainingNotFoundError);

      // Athlete still reads own logged template session after leaving the group
      await removeAthleteFromGroup(secondGroupId, athleteId);
      expect(
        await repo.getSessionLogForAthlete({
          orgId,
          athleteId,
          sessionId: sharedGroupSession.id,
        })
      ).toEqual(ath1SharedLog);
    });

    it("preserves ex-member own historical reads while revoking Manager access across all read endpoints", async () => {
      const {
        repo,
        orgId,
        otherOrgId,
        athleteId,
        sharedGroupSession,
        freeSession,
        customizedSession,
        ath1SharedLog,
        ath2SharedLog,
        ath1FreeLog,
        ath1CustomizedLog,
        removeMember,
      } = await seedReadScenario();

      // Athlete leaves the club completely (#2)
      await removeMember(orgId, athleteId);

      // Ex-member still reads own logs via getOwnSessionLog & listOwnSessionLogs (with optional orgId and limit)
      expect(
        await repo.getOwnSessionLog({
          orgId,
          athleteId,
          sessionId: ath1FreeLog.sessionId,
        })
      ).toEqual(ath1FreeLog);
      expect(
        await repo.getOwnSessionLog({
          orgId: otherOrgId,
          athleteId,
          sessionId: ath1FreeLog.sessionId,
        })
      ).toBeNull();
      expect(
        (await repo.listOwnSessionLogs({ athleteId })).map((l) => l.id)
      ).toEqual([ath1CustomizedLog.id, ath1FreeLog.id, ath1SharedLog.id]);
      expect(
        (await repo.listOwnSessionLogs({ athleteId, orgId })).map((l) => l.id)
      ).toEqual([ath1CustomizedLog.id, ath1FreeLog.id, ath1SharedLog.id]);
      expect(
        (await repo.listOwnSessionLogs({ athleteId, orgId, limit: 2 })).map(
          (l) => l.id
        )
      ).toEqual([ath1CustomizedLog.id, ath1FreeLog.id]);
      expect(
        await repo.listOwnSessionLogs({ athleteId, orgId: otherOrgId })
      ).toEqual([]);

      // Manager loses access to ex-member across single, session list, and athlete list
      const noopAfterRead = async () => {};
      await expect(
        repo.getSessionLogForManager(
          { orgId, sessionId: freeSession.id },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForManager(
          { orgId, sessionId: customizedSession.id },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.getSessionLogForManager(
          {
            orgId,
            sessionId: sharedGroupSession.id,
            athleteId,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.listSessionLogsForSessionForManager(
          {
            orgId,
            sessionId: freeSession.id,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.listSessionLogsForSessionForManager(
          {
            orgId,
            sessionId: customizedSession.id,
          },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);
      await expect(
        repo.listAthleteSessionLogsForManager(
          { orgId, athleteId },
          noopAfterRead
        )
      ).rejects.toThrow(TrainingNotFoundError);

      const remainingForSession =
        await repo.listSessionLogsForSessionForManager(
          {
            orgId,
            sessionId: sharedGroupSession.id,
          },
          noopAfterRead
        );
      expect(remainingForSession.map((l) => l.id)).toEqual([ath2SharedLog.id]);
    });

    it("passes previous volume state to updateSessionLog callbacks and rolls back if beforeWrite throws", async () => {
      const { repo, orgId, athleteId, freeSession, ath1FreeLog, getSessionLog } =
        await seedReadScenario();

      // Failing beforeWrite aborts before updating the row
      await expect(
        repo.updateSessionLog(
          orgId,
          athleteId,
          freeSession.id,
          { distanceM: 12000 },
          undefined,
          async () => {
            throw new Error("beforeWrite_abort");
          }
        )
      ).rejects.toThrow("beforeWrite_abort");
      expect((await getSessionLog(freeSession.id, athleteId))?.distanceM).toBe(
        ath1FreeLog.distanceM
      );

      // Successful update receives previous and next volume state in order
      const events: string[] = [];
      let seenPrevious: {
        completed: boolean;
        distanceM: number | null;
        performedAt: Date;
      } | null = null;
      await repo.updateSessionLog(
        orgId,
        athleteId,
        freeSession.id,
        { distanceM: 12000, performedAt: "2026-08-05T10:00:00.000Z" },
        async (updated, _tx, previous) => {
          events.push(`after:${updated.distanceM}`);
          seenPrevious = previous;
        },
        async (next, previous) => {
          events.push(`before:${previous.distanceM}->${next.distanceM}`);
        }
      );

      expect(events).toEqual(["before:8000->12000", "after:12000"]);
      expect(seenPrevious).toEqual({
        completed: true,
        distanceM: 8000,
        performedAt: new Date("2026-08-03T09:00:00.000Z"),
      });
    });

    it("invokes deleteFreeSession afterDelete only when a SessionLog existed and rolls back on failure", async () => {
      const { repo, orgId, athleteId, getSessionLog } = getFixture();

      const unlogged = await repo.createFreeSession({
        orgId,
        athleteId,
        sessionType: "rodaje",
        scheduledAt: "2026-08-10",
        targetDistanceM: 5000,
        targetDurationS: null,
        targetPaceSPerKm: null,
      });
      const deletedCallbacks: Array<{ sessionLogId: string; sessionId: string }> =
        [];
      await repo.deleteFreeSession(orgId, athleteId, unlogged.id, async (d) => {
        deletedCallbacks.push(d);
      });
      expect(deletedCallbacks).toHaveLength(0);

      const logged = await repo.createFreeSessionWithLog({
        orgId,
        athleteId,
        session: {
          sessionType: "fartlek",
          scheduledAt: "2026-08-11",
          targetDistanceM: 6000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        },
        log: {
          completed: true,
          rpe: null,
          distanceM: 6000,
          durationS: 1900,
          extra: null,
        },
      });

      // Failure in afterDelete rolls back both Free Session and cascaded SessionLog
      await expect(
        repo.deleteFreeSession(orgId, athleteId, logged.session.id, async () => {
          throw new Error("deleteFreeSession callback failed");
        })
      ).rejects.toThrow("deleteFreeSession callback failed");
      expect(await getSessionLog(logged.session.id, athleteId)).toEqual(
        logged.log
      );

      // Success invokes afterDelete with { sessionLogId, sessionId }
      await repo.deleteFreeSession(
        orgId,
        athleteId,
        logged.session.id,
        async (d) => {
          deletedCallbacks.push(d);
        }
      );
      expect(deletedCallbacks).toEqual([
        { sessionLogId: logged.log.id, sessionId: logged.session.id },
      ]);
      expect(await getSessionLog(logged.session.id, athleteId)).toBeNull();
    });

    it("invokes updateFreeSession afterLoggedUpdate only when sessionType changes on a logged Free Session and rolls back on failure", async () => {
      const { repo, orgId, athleteId } = getFixture();

      const unlogged = await repo.createFreeSession({
        orgId,
        athleteId,
        sessionType: "rodaje",
        scheduledAt: "2026-08-12",
        targetDistanceM: 5000,
        targetDurationS: null,
        targetPaceSPerKm: null,
      });
      const updateCallbacks: Array<{ sessionLogId: string; sessionId: string }> =
        [];
      await repo.updateFreeSession(
        orgId,
        athleteId,
        unlogged.id,
        { sessionType: "intervalos" },
        async (updated) => {
          updateCallbacks.push(updated);
        }
      );
      expect(updateCallbacks).toHaveLength(0);

      const logged = await repo.createFreeSessionWithLog({
        orgId,
        athleteId,
        session: {
          sessionType: "rodaje",
          scheduledAt: "2026-08-13",
          targetDistanceM: 6000,
          targetDurationS: null,
          targetPaceSPerKm: null,
        },
        log: {
          completed: true,
          rpe: null,
          distanceM: 6000,
          durationS: 1800,
          extra: null,
        },
      });

      // Unchanged sessionType does not invoke callback
      await repo.updateFreeSession(
        orgId,
        athleteId,
        logged.session.id,
        { targetDistanceM: 7000 },
        async (updated) => {
          updateCallbacks.push(updated);
        }
      );
      expect(updateCallbacks).toHaveLength(0);

      // Failure in afterLoggedUpdate rolls back the sessionType update
      await expect(
        repo.updateFreeSession(
          orgId,
          athleteId,
          logged.session.id,
          { sessionType: "fartlek" },
          async () => {
            throw new Error("updateFreeSession callback failed");
          }
        )
      ).rejects.toThrow("updateFreeSession callback failed");
      const scheduleAfterRollback = await repo.getAthleteSchedule(orgId, athleteId);
      expect(
        scheduleAfterRollback.find((s) => s.id === logged.session.id)?.sessionType
      ).toBe("rodaje");

      // Changing sessionType on a logged Free Session invokes afterLoggedUpdate
      const updated = await repo.updateFreeSession(
        orgId,
        athleteId,
        logged.session.id,
        { sessionType: "fartlek" },
        async (info) => {
          updateCallbacks.push(info);
        }
      );
      expect(updated.sessionType).toBe("fartlek");
      expect(updateCallbacks).toEqual([
        { sessionLogId: logged.log.id, sessionId: logged.session.id },
      ]);
    });

    it("passes healthConsentGranted metadata to SessionLog afterWrite only when consent transitions", async () => {
      const { repo, orgId, athleteId } = getFixture();

      const free1 = await repo.createFreeSession({
        orgId,
        athleteId,
        sessionType: "rodaje",
        scheduledAt: "2026-08-14",
        targetDistanceM: 5000,
        targetDurationS: null,
        targetPaceSPerKm: null,
      });

      let firstGrantMeta: boolean | undefined;
      await repo.createSessionLog(
        {
          orgId,
          sessionId: free1.id,
          athleteId,
          completed: true,
          rpe: 6,
          distanceM: 5000,
          durationS: 1500,
          extra: null,
          grantHealthConsent: true,
        },
        async (_log, _tx, meta) => {
          firstGrantMeta = meta?.healthConsentGranted;
        }
      );
      expect(firstGrantMeta).toBe(true);

      // Repeating grantHealthConsent when already consented reports healthConsentGranted: false
      let repeatUpdateMeta: boolean | undefined;
      await repo.updateSessionLog(
        orgId,
        athleteId,
        free1.id,
        { rpe: 7, grantHealthConsent: true },
        async (_log, _tx, _previous, meta) => {
          repeatUpdateMeta = meta?.healthConsentGranted;
        }
      );
      expect(repeatUpdateMeta).toBe(false);

      let repeatFreeWithLogMeta: boolean | undefined;
      await repo.createFreeSessionWithLog(
        {
          orgId,
          athleteId,
          session: {
            sessionType: "intervalos",
            scheduledAt: "2026-08-15",
            targetDistanceM: 4000,
            targetDurationS: null,
            targetPaceSPerKm: null,
          },
          log: {
            completed: true,
            rpe: 8,
            distanceM: 4000,
            durationS: 1200,
            extra: null,
            grantHealthConsent: true,
          },
        },
        async (_log, _tx, meta) => {
          repeatFreeWithLogMeta = meta?.healthConsentGranted;
        }
      );
      expect(repeatFreeWithLogMeta).toBe(false);
    });
  });
}
