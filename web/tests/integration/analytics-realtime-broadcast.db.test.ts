// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { calculateVolumeTrend } from "@/lib/analytics/volume-trend";
import { PrismaUserRepository } from "@/lib/auth/user-repository";
import { recordAudits } from "@/lib/gdpr/audit";
import { notify } from "@/lib/notifications/notify";
import { prisma } from "@/lib/prisma";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { PrismaTrainingRepository } from "@/lib/training/prisma-training-repository";
import { TrainingService } from "@/lib/training/training-service";

// Needs a real Postgres (LISTEN/NOTIFY): runs via `make test`.
const ID = (suffix: string) => `441b0000-0000-4000-8000-000000000${suffix}`;
const ORG_ID = ID("0a1");
const MANAGER_ID = ID("001");
const ATHLETE_ID = ID("002");
const GROUP_ID = ID("0b1");
const SESSION_ID = ID("0c1");
const USERS = [MANAGER_ID, ATHLETE_ID];

function listen() {
  const received: RealtimeEvent[] = [];
  const unsubscribe = subscribe((event) => {
    received.push(event);
  });

  async function waitForEvent(predicate: (event: RealtimeEvent) => boolean, label: string) {
    for (let i = 0; i < 100; i++) {
      const found = received.find(predicate);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`no realtime event matching ${label}`);
  }

  return { received, unsubscribe, waitForEvent };
}

describe("Analytics & health consent realtime broadcast (#441)", () => {
  const trainingRepo = new PrismaTrainingRepository(prisma);
  const trainingService = new TrainingService(trainingRepo, notify, {
    calculateVolumeTrend,
    recordAudits,
  });
  const userRepo = new PrismaUserRepository(prisma);
  let listener: ReturnType<typeof listen> | undefined;

  beforeAll(async () => {
    await ensureListener();
    await prisma.user.createMany({
      data: [
        { id: MANAGER_ID, email: "bcast441-mgr@example.test", nick: "Mgr441" },
        { id: ATHLETE_ID, email: "bcast441-ath@example.test", nick: "Ath441" },
      ],
    });
    await prisma.organization.create({
      data: { id: ORG_ID, name: "Club Bcast 441", timezone: "Europe/Madrid" },
    });
    await prisma.membership.createMany({
      data: [
        { userId: MANAGER_ID, orgId: ORG_ID, role: "manager" },
        { userId: ATHLETE_ID, orgId: ORG_ID, role: "athlete" },
      ],
    });
    await prisma.group.create({
      data: { id: GROUP_ID, orgId: ORG_ID, name: "Grupo 441", level: "Intermedio", objective: "10K" },
    });
    await prisma.groupMember.create({
      data: { groupId: GROUP_ID, userId: ATHLETE_ID },
    });
    await prisma.trainingSession.create({
      data: {
        id: SESSION_ID,
        orgId: ORG_ID,
        groupId: GROUP_ID,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-10T08:00:00.000Z"),
      },
    });
  });

  afterEach(() => {
    listener?.unsubscribe();
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: USERS } } });
    await prisma.sessionLog.deleteMany({ where: { athleteId: { in: USERS } } });
    await prisma.trainingSession.deleteMany({ where: { orgId: ORG_ID } });
    await prisma.organization.deleteMany({ where: { id: ORG_ID } });
    await prisma.user.deleteMany({ where: { id: { in: USERS } } });
    await closeListener();
    await prisma.$disconnect();
  });

  it("emits analytics_updated with ID-only payload on create, update, delete, and free-session-with-log", async () => {
    listener = listen();

    await trainingService.createSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID, {
      completed: true,
      rpe: 7,
      distanceM: 10000,
      durationS: 3000,
      grantHealthConsent: true,
    });

    const createdEvent = await listener.waitForEvent(
      (e) => e.channel === ANALYTICS_UPDATED_CHANNEL && e.payload.sessionId === SESSION_ID,
      "createSessionLog",
    );
    expect(createdEvent).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: ORG_ID, athleteId: ATHLETE_ID, sessionId: SESSION_ID },
    });

    listener.received.length = 0;
    await trainingService.updateSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID, {
      rpe: 8,
      distanceM: 11000,
    });
    const updatedEvent = await listener.waitForEvent(
      (e) => e.channel === ANALYTICS_UPDATED_CHANNEL && e.payload.sessionId === SESSION_ID,
      "updateSessionLog",
    );
    expect(Object.keys(updatedEvent.payload).sort()).toEqual(["athleteId", "orgId", "sessionId"]);

    listener.received.length = 0;
    const freeResult = await trainingService.createFreeSessionWithLog(ATHLETE_ID, ORG_ID, {
      sessionType: "fartlek",
      scheduledAt: "2026-12-11",
      completed: true,
      rpe: 6,
      distanceM: 6000,
      durationS: 1800,
    });
    const freeEvent = await listener.waitForEvent(
      (e) =>
        e.channel === ANALYTICS_UPDATED_CHANNEL &&
        e.payload.sessionId === freeResult.session.id,
      "createFreeSessionWithLog",
    );
    expect(freeEvent).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: freeResult.session.id,
      },
    });

    listener.received.length = 0;
    await trainingService.deleteSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID);
    const deletedEvent = await listener.waitForEvent(
      (e) => e.channel === ANALYTICS_UPDATED_CHANNEL && e.payload.sessionId === SESSION_ID,
      "deleteSessionLog",
    );
    expect(deletedEvent).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: ORG_ID, athleteId: ATHLETE_ID, sessionId: SESSION_ID },
    });
  });

  it("emits health_consent_updated with only athleteId on consent change and purge, never on no-op or in notifications table", async () => {
    listener = listen();

    // Ensure known baseline: withdraw first if set by previous test
    await userRepo.withdrawHealthConsent(ATHLETE_ID);
    // Drain any event from resetting baseline
    await new Promise((resolve) => setTimeout(resolve, 60));
    listener.received.length = 0;

    const notificationsBefore = await prisma.notification.count({
      where: { userId: { in: USERS } },
    });

    // Give consent -> emits once
    await userRepo.giveHealthConsent(ATHLETE_ID, 1);
    const givenEvent = await listener.waitForEvent(
      (e) => e.channel === HEALTH_CONSENT_UPDATED_CHANNEL && e.payload.athleteId === ATHLETE_ID,
      "giveHealthConsent",
    );
    expect(givenEvent).toEqual({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: ATHLETE_ID },
    });

    // Repeat same version -> no-op, no extra event (flushed by the subsequent withdrawHealthConsent)
    listener.received.length = 0;
    await userRepo.giveHealthConsent(ATHLETE_ID, 1);
    await userRepo.withdrawHealthConsent(ATHLETE_ID);
    await listener.waitForEvent(
      (e) => e.channel === HEALTH_CONSENT_UPDATED_CHANNEL && e.payload.athleteId === ATHLETE_ID,
      "withdrawHealthConsent",
    );
    const consentEventsAfterRepeat = listener.received.filter(
      (e) => e.channel === HEALTH_CONSENT_UPDATED_CHANNEL && e.payload.athleteId === ATHLETE_ID,
    );
    expect(consentEventsAfterRepeat).toHaveLength(1);

    // Purge -> emits once with athleteId only
    listener.received.length = 0;
    await userRepo.purgeHealthData(ATHLETE_ID);
    const purgeEvent = await listener.waitForEvent(
      (e) => e.channel === HEALTH_CONSENT_UPDATED_CHANNEL && e.payload.athleteId === ATHLETE_ID,
      "purgeHealthData",
    );
    expect(purgeEvent).toEqual({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: ATHLETE_ID },
    });

    const notificationsAfter = await prisma.notification.count({
      where: { userId: { in: USERS } },
    });
    expect(notificationsAfter).toBe(notificationsBefore);
  });
});
