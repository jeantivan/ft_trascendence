// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { calculateVolumeTrend } from "@/lib/analytics/volume-trend";
import { PrismaUserRepository } from "@/lib/auth/user-repository";
import { recordAudits } from "@/lib/gdpr/audit";
import { notify } from "@/lib/notifications/notify";
import { prisma } from "@/lib/prisma";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { subscribe, type CanReceive, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { publish } from "@/lib/realtime/publish";
import { PrismaTrainingRepository } from "@/lib/training/prisma-training-repository";
import { TrainingService } from "@/lib/training/training-service";

// Needs a real Postgres (LISTEN/NOTIFY): runs via `make test`.
const ID = (suffix: string) => `441b0000-0000-4000-8000-000000000${suffix}`;
const ORG_ID = ID("0a1");
const OTHER_ORG_ID = ID("0a2");
const MANAGER_ID = ID("001");
const ATHLETE_ID = ID("002");
const OTHER_CLUB_MANAGER_ID = ID("003");
const GROUP_ID = ID("0b1");
const SESSION_ID = ID("0c1");
const SENTINEL_SESSION_ID = ID("0c9");
const USERS = [MANAGER_ID, ATHLETE_ID, OTHER_CLUB_MANAGER_ID];

type DeliveredEvent = {
  event: RealtimeEvent;
  canReceive: CanReceive;
};

function listen() {
  const received: DeliveredEvent[] = [];
  const unsubscribe = subscribe((event, canReceive) => {
    received.push({ event, canReceive });
  });

  async function waitForEvent(
    predicate: (entry: DeliveredEvent) => boolean,
    label: string,
  ) {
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

function createFailingPublishDb(): PrismaClient {
  return new Proxy(prisma, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (fn: (tx: unknown) => Promise<unknown>) =>
          target.$transaction(async (realTx) => {
            const txProxy = new Proxy(realTx, {
              get(txTarget, txProp, txReceiver) {
                if (txProp === "$executeRaw") {
                  return async () => {
                    throw new Error("forced_publish_failure");
                  };
                }
                return Reflect.get(txTarget, txProp, txReceiver);
              },
            });
            return fn(txProxy);
          });
      }
      return Reflect.get(target, prop, receiver);
    },
  });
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
        {
          id: OTHER_CLUB_MANAGER_ID,
          email: "bcast441-mgr2@example.test",
          nick: "Mgr441B",
        },
      ],
    });
    await prisma.organization.createMany({
      data: [
        { id: ORG_ID, name: "Club Bcast 441", timezone: "Europe/Madrid" },
        { id: OTHER_ORG_ID, name: "Club Bcast 441 B", timezone: "Europe/Madrid" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: MANAGER_ID, orgId: ORG_ID, role: "manager" },
        { userId: ATHLETE_ID, orgId: ORG_ID, role: "athlete" },
        { userId: OTHER_CLUB_MANAGER_ID, orgId: OTHER_ORG_ID, role: "manager" },
        { userId: ATHLETE_ID, orgId: OTHER_ORG_ID, role: "athlete" },
      ],
    });
    await prisma.group.create({
      data: {
        id: GROUP_ID,
        orgId: ORG_ID,
        name: "Grupo 441",
        level: "Intermedio",
        objective: "10K",
      },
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

  beforeEach(async () => {
    await prisma.sessionLog.deleteMany({ where: { athleteId: ATHLETE_ID } });
    await prisma.trainingSession.deleteMany({
      where: { orgId: ORG_ID, origin: "free" },
    });
    await prisma.user.update({
      where: { id: ATHLETE_ID },
      data: { healthConsentAt: null, healthConsentVersion: null },
    });
  });

  afterEach(() => {
    listener?.unsubscribe();
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: USERS } } });
    await prisma.sessionLog.deleteMany({ where: { athleteId: { in: USERS } } });
    await prisma.trainingSession.deleteMany({
      where: { orgId: { in: [ORG_ID, OTHER_ORG_ID] } },
    });
    await prisma.organization.deleteMany({
      where: { id: { in: [ORG_ID, OTHER_ORG_ID] } },
    });
    await prisma.user.deleteMany({ where: { id: { in: USERS } } });
    await closeListener();
    await prisma.$disconnect();
  });

  it("emits analytics_updated and inline health_consent_updated across clubs, plus Free Session edits and cascaded deletes", async () => {
    listener = listen();

    // 1. createSessionLog with inline grantHealthConsent emits both analytics_updated (ORG_ID only)
    //    and health_consent_updated (delivered to managers of all clubs where Athlete belongs)
    await trainingService.createSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID, {
      completed: true,
      rpe: 7,
      distanceM: 10000,
      durationS: 3000,
      grantHealthConsent: true,
    });

    const createdEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === SESSION_ID,
      "createSessionLog",
    );
    expect(createdEvent.event).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: ORG_ID, athleteId: ATHLETE_ID, sessionId: SESSION_ID },
    });
    expect(createdEvent.canReceive(ATHLETE_ID)).toBe(true);
    expect(createdEvent.canReceive(MANAGER_ID)).toBe(true);
    expect(createdEvent.canReceive(OTHER_CLUB_MANAGER_ID)).toBe(false);

    const inlineConsentEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === HEALTH_CONSENT_UPDATED_CHANNEL &&
        event.payload.athleteId === ATHLETE_ID,
      "inline grantHealthConsent",
    );
    expect(inlineConsentEvent.event).toEqual({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: ATHLETE_ID },
    });
    expect(inlineConsentEvent.canReceive(ATHLETE_ID)).toBe(true);
    expect(inlineConsentEvent.canReceive(MANAGER_ID)).toBe(true);
    expect(inlineConsentEvent.canReceive(OTHER_CLUB_MANAGER_ID)).toBe(true);

    // 2. updateSessionLog (already consented) emits analytics_updated only
    listener.received.length = 0;
    await trainingService.updateSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID, {
      rpe: 8,
      distanceM: 11000,
      grantHealthConsent: true,
    });
    const updatedEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === SESSION_ID,
      "updateSessionLog",
    );
    expect(Object.keys(updatedEvent.event.payload).sort()).toEqual([
      "athleteId",
      "orgId",
      "sessionId",
    ]);

    // 3. createFreeSessionWithLog emits analytics_updated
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
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === freeResult.session.id,
      "createFreeSessionWithLog",
    );
    expect(freeEvent.event).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: freeResult.session.id,
      },
    });
    // No redundant health_consent_updated from repeat grantHealthConsent in step 2
    expect(
      listener.received.filter(({ event }) => event.channel === HEALTH_CONSENT_UPDATED_CHANNEL),
    ).toHaveLength(0);

    // 4. updateFreeSession: editing non-sessionType field or unlogged Free Session stays silent;
    //    changing sessionType on a logged Free Session emits analytics_updated
    listener.received.length = 0;
    const unloggedFree = await trainingService.createFreeSession(ATHLETE_ID, ORG_ID, {
      sessionType: "rodaje",
      scheduledAt: "2026-12-12",
      targetDistanceM: 5000,
    });
    await trainingService.updateFreeSession(ATHLETE_ID, ORG_ID, unloggedFree.id, {
      sessionType: "cuestas",
    });
    await trainingService.deleteFreeSession(ATHLETE_ID, ORG_ID, unloggedFree.id);
    await trainingService.updateFreeSession(ATHLETE_ID, ORG_ID, freeResult.session.id, {
      targetDistanceM: 7000,
    });
    await trainingService.updateFreeSession(ATHLETE_ID, ORG_ID, freeResult.session.id, {
      sessionType: "intervalos",
    });
    const freeEditedEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === freeResult.session.id,
      "updateFreeSession sessionType",
    );
    expect(freeEditedEvent.event).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: freeResult.session.id,
      },
    });
    expect(
      listener.received.filter(
        ({ event }) =>
          event.channel === ANALYTICS_UPDATED_CHANNEL &&
          event.payload.sessionId === unloggedFree.id,
      ),
    ).toHaveLength(0);
    expect(
      listener.received.filter(
        ({ event }) =>
          event.channel === ANALYTICS_UPDATED_CHANNEL &&
          event.payload.sessionId === freeResult.session.id,
      ),
    ).toHaveLength(1);

    // 5. deleteFreeSession on a logged Free Session emits analytics_updated
    listener.received.length = 0;
    await trainingService.deleteFreeSession(ATHLETE_ID, ORG_ID, freeResult.session.id);
    const freeDeletedEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === freeResult.session.id,
      "deleteFreeSession with log",
    );
    expect(freeDeletedEvent.event).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: freeResult.session.id,
      },
    });

    // 6. deleteSessionLog emits analytics_updated
    listener.received.length = 0;
    await trainingService.deleteSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID);
    const deletedEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === SESSION_ID,
      "deleteSessionLog",
    );
    expect(deletedEvent.event).toEqual({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: ORG_ID, athleteId: ATHLETE_ID, sessionId: SESSION_ID },
    });
  });

  it("emits health_consent_updated with only athleteId on consent change and purge, never on no-op or in notifications table", async () => {
    listener = listen();

    const notificationsBefore = await prisma.notification.count({
      where: { userId: { in: USERS } },
    });

    // Give consent -> emits once
    await userRepo.giveHealthConsent(ATHLETE_ID, 1);
    const givenEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === HEALTH_CONSENT_UPDATED_CHANNEL &&
        event.payload.athleteId === ATHLETE_ID,
      "giveHealthConsent",
    );
    expect(givenEvent.event).toEqual({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: ATHLETE_ID },
    });
    expect(givenEvent.canReceive(ATHLETE_ID)).toBe(true);
    expect(givenEvent.canReceive(MANAGER_ID)).toBe(true);
    expect(givenEvent.canReceive(OTHER_CLUB_MANAGER_ID)).toBe(true);

    // Repeat same version -> no-op, no extra event (flushed by the subsequent withdrawHealthConsent)
    listener.received.length = 0;
    await userRepo.giveHealthConsent(ATHLETE_ID, 1);
    await userRepo.withdrawHealthConsent(ATHLETE_ID);
    await listener.waitForEvent(
      ({ event }) =>
        event.channel === HEALTH_CONSENT_UPDATED_CHANNEL &&
        event.payload.athleteId === ATHLETE_ID,
      "withdrawHealthConsent",
    );
    const consentEventsAfterRepeat = listener.received.filter(
      ({ event }) =>
        event.channel === HEALTH_CONSENT_UPDATED_CHANNEL &&
        event.payload.athleteId === ATHLETE_ID,
    );
    expect(consentEventsAfterRepeat).toHaveLength(1);

    // Purge -> emits once with athleteId only
    listener.received.length = 0;
    await userRepo.purgeHealthData(ATHLETE_ID);
    const purgeEvent = await listener.waitForEvent(
      ({ event }) =>
        event.channel === HEALTH_CONSENT_UPDATED_CHANNEL &&
        event.payload.athleteId === ATHLETE_ID,
      "purgeHealthData",
    );
    expect(purgeEvent.event).toEqual({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: ATHLETE_ID },
    });

    const notificationsAfter = await prisma.notification.count({
      where: { userId: { in: USERS } },
    });
    expect(notificationsAfter).toBe(notificationsBefore);
  });

  it("rolls back DB writes and delivers no realtime events when TrainingService or PrismaUserRepository transactions fail", async () => {
    listener = listen();

    // 1. TrainingService: publish fails after analytics_updated -> rolls back log & inline consent
    const failingTrainingService = new TrainingService(trainingRepo, notify, {
      calculateVolumeTrend,
      recordAudits,
      publishEvent: async (tx, channel, payload) => {
        if (channel === ANALYTICS_UPDATED_CHANNEL) {
          await publish(tx, channel, payload);
          return;
        }
        throw new Error("forced_training_rollback");
      },
    });
    await expect(
      failingTrainingService.createSessionLog(ATHLETE_ID, ORG_ID, SESSION_ID, {
        completed: true,
        rpe: 7,
        distanceM: 9000,
        durationS: 2700,
        grantHealthConsent: true,
      }),
    ).rejects.toThrow("forced_training_rollback");

    expect(
      await prisma.sessionLog.findUnique({
        where: { sessionId_athleteId: { sessionId: SESSION_ID, athleteId: ATHLETE_ID } },
      }),
    ).toBeNull();
    const userAfterTrainingRollback = await prisma.user.findUniqueOrThrow({
      where: { id: ATHLETE_ID },
      select: { healthConsentAt: true },
    });
    expect(userAfterTrainingRollback.healthConsentAt).toBeNull();

    // 2. PrismaUserRepository.giveHealthConsent: publish fails -> rolls back consent update
    const failingUserRepo = new PrismaUserRepository(createFailingPublishDb());
    await expect(failingUserRepo.giveHealthConsent(ATHLETE_ID, 1)).rejects.toThrow(
      "forced_publish_failure",
    );
    const userAfterConsentRollback = await prisma.user.findUniqueOrThrow({
      where: { id: ATHLETE_ID },
      select: { healthConsentAt: true },
    });
    expect(userAfterConsentRollback.healthConsentAt).toBeNull();

    // 3. PrismaUserRepository.purgeHealthData: publish fails -> rolls back RPE purge
    await prisma.sessionLog.create({
      data: {
        sessionId: SESSION_ID,
        athleteId: ATHLETE_ID,
        completed: true,
        rpe: 7,
        distanceM: 5000,
        durationS: 1500,
        performedAt: new Date("2026-12-10T09:00:00.000Z"),
      },
    });
    await expect(failingUserRepo.purgeHealthData(ATHLETE_ID)).rejects.toThrow(
      "forced_publish_failure",
    );
    const logAfterPurgeRollback = await prisma.sessionLog.findUniqueOrThrow({
      where: { sessionId_athleteId: { sessionId: SESSION_ID, athleteId: ATHLETE_ID } },
      select: { rpe: true },
    });
    expect(logAfterPurgeRollback.rpe).toBe(7);

    // Flush Postgres NOTIFY queue with a committed sentinel: none of the rolled-back events arrived
    await prisma.$transaction(async (tx) => {
      await publish(tx, ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: SENTINEL_SESSION_ID,
      });
    });
    await listener.waitForEvent(
      ({ event }) =>
        event.channel === ANALYTICS_UPDATED_CHANNEL &&
        event.payload.sessionId === SENTINEL_SESSION_ID,
      "rollback sentinel",
    );

    expect(
      listener.received.filter(
        ({ event }) =>
          (event.channel === ANALYTICS_UPDATED_CHANNEL &&
            event.payload.sessionId === SESSION_ID) ||
          event.channel === HEALTH_CONSENT_UPDATED_CHANNEL,
      ),
    ).toHaveLength(0);
  });
});
