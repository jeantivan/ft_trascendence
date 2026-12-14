// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { PrismaUserRepository } from "@/lib/auth/user-repository";
import { PrismaEventRepository } from "@/lib/events/event-repository";
import { PrismaFeedbackRepository, type FeedbackDependencies } from "@/lib/events/feedback-repository";
import { recordAudit } from "@/lib/gdpr/audit";
import { FEEDBACK_RECEIVED } from "@/lib/notifications/catalog";
import { notify, type NotifyInput } from "@/lib/notifications/notify";
import { withLockHarness } from "../support/lock-harness";

const PREFIX = "feedback-repository-";
const NOW = new Date("2030-01-02T12:00:00.000Z");
// Two hours before NOW: the Event already started, so it can have Feedback
const STARTS_AT = new Date("2030-01-02T10:00:00.000Z");
// Two hours after NOW: an Event that starts then has not started
const LATER = new Date("2030-01-02T14:00:00.000Z");
const BODY = "Buen ritmo en las series; la próxima vez, más calentamiento.";
// What the fake notify received, from any repository of the file, so afterEach empties it
const sentNotifications: NotifyInput[] = [];
const fakeDeps: FeedbackDependencies = {
  // Records the call instead of writing to notifications. null: what the real one
  // returns when it sends nothing; the repository does not look at it
  notify: async (_tx, input) => {
    sentNotifications.push(input);
    return null;
  },
  recordAudit,
};
const repository = new PrismaFeedbackRepository(prisma, fakeDeps);
let count = 0;

type Scene = { orgId: string; managerId: string; athleteId: string; eventId: string };

// A real member of the club. The Athlete gave the health consent; the Manager did not need to
async function addMember(orgId: string, role: "manager" | "athlete"): Promise<string> {
  const consent = role === "athlete" ? { healthConsentAt: NOW, healthConsentVersion: 1 } : {};
  const user = await prisma.user.create({
    data: { email: `${PREFIX}${count++}@example.com`, ...consent, memberships: { create: { orgId, role } } },
  });
  return user.id;
}

// An Event linked to a Template Session that already started, where the Athlete has an approved spot
async function addStartedEvent(orgId: string, athleteId: string): Promise<string> {
  const session = await prisma.trainingSession.create({
    data: { orgId, origin: "template", sessionType: "rodaje", scheduledAt: STARTS_AT },
  });
  const event = await prisma.event.create({
    data: { orgId, title: "Rodaje con el grupo", location: "Retiro", startsAt: STARTS_AT, sessionId: session.id },
  });
  await prisma.spotRequest.create({ data: { eventId: event.id, userId: athleteId, status: "approved" } });
  return event.id;
}

// What Feedback needs: a club with its Manager, and an Athlete with an approved spot in an
// Event linked to a Template Session that already started
async function createScene(): Promise<Scene> {
  const club = await prisma.organization.create({
    data: { name: `${PREFIX}${count++}`, timezone: "Europe/Madrid" },
  });
  const managerId = await addMember(club.id, "manager");
  const athleteId = await addMember(club.id, "athlete");
  const eventId = await addStartedEvent(club.id, athleteId);
  return { orgId: club.id, managerId, athleteId, eventId };
}

afterEach(async () => {
  sentNotifications.length = 0;
  // audit_log has no foreign key to users: its rows stay behind unless deleted by actor
  const users = await prisma.user.findMany({ where: { email: { startsWith: PREFIX } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: users.map((user) => user.id) } } });
  // Sessions first: a club that has them cannot be deleted (onDelete: Restrict)
  await prisma.trainingSession.deleteMany({ where: { organization: { name: { startsWith: PREFIX } } } });
  // The club takes its Events and memberships; each Athlete takes their Feedback (Cascade)
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("PrismaFeedbackRepository.createFeedback", () => {
  it("a Manager gives Feedback to an approved Athlete", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    const saved = await prisma.feedback.findMany({
      where: { athleteId },
      select: { id: true, eventId: true, managerId: true, body: true },
    });
    expect(saved).toEqual([{ id: expect.any(String), eventId, managerId, body: BODY }]);
    expect(result).toEqual({ ok: true, feedbackId: saved[0].id });
  });

  it("tells the Athlete, with ids only", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    const feedbackId = result.ok ? result.feedbackId : "";
    // Exactly this payload: the body of the Feedback is health data and never goes in it
    expect(sentNotifications).toEqual([
      { userId: athleteId, type: FEEDBACK_RECEIVED, payload: { orgId, eventId, feedbackId } },
    ]);
  });

  it("records the Manager's write in the audit log, without the body", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    const feedbackId = result.ok ? result.feedbackId : "";
    // Every column with content: the body is in none of them
    const rows = await prisma.auditLog.findMany({
      where: { actorId: managerId },
      select: { actorRole: true, action: true, resource: true, resourceId: true, subjectId: true },
    });
    expect(rows).toEqual([
      { actorRole: "manager", action: "create", resource: "feedback", resourceId: feedbackId, subjectId: athleteId },
    ]);
  });

  it("refuses an Event that does not exist", async () => {
    const { managerId, athleteId } = await createScene();

    const result = await repository.createFeedback(
      managerId,
      { eventId: crypto.randomUUID(), athleteId, body: BODY },
      NOW,
    );

    expect(result).toEqual({ ok: false, reason: "not-found" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  // Each refusal breaks its own condition and the next one in the order: the first one wins
  it("refuses a cancelled Event, even without a Template Session", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await prisma.event.update({ where: { id: eventId }, data: { cancelledAt: STARTS_AT, sessionId: null } });

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    expect(result).toEqual({ ok: false, reason: "cancelled" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  it("refuses an Event without a Template Session, even if it has not started", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await prisma.event.update({ where: { id: eventId }, data: { sessionId: null, startsAt: LATER } });

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    expect(result).toEqual({ ok: false, reason: "no-session" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  it("refuses an Event that has not started, even without an approved spot", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await prisma.event.update({ where: { id: eventId }, data: { startsAt: LATER } });
    await prisma.spotRequest.update({
      where: { eventId_userId: { eventId, userId: athleteId } },
      data: { status: "pending" },
    });

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    expect(result).toEqual({ ok: false, reason: "not-started" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  it.each([{ spot: "pending" }, { spot: "rejected" }, { spot: "none" }] as const)(
    "refuses an Athlete whose spot is $spot, even outside the club",
    async ({ spot }) => {
      const { orgId, managerId, athleteId, eventId } = await createScene();
      const spotKey = { eventId_userId: { eventId, userId: athleteId } };
      if (spot === "none") {
        await prisma.spotRequest.delete({ where: spotKey });
      } else {
        await prisma.spotRequest.update({ where: spotKey, data: { status: spot } });
      }
      await prisma.membership.delete({ where: { userId_orgId: { userId: athleteId, orgId } } });

      const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

      expect(result).toEqual({ ok: false, reason: "not-approved" });
      expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
    },
  );

  it("refuses an Athlete who left the club, even without consent", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    // Their spot stays approved: leaving the club after the Event started does not touch it
    await prisma.membership.delete({ where: { userId_orgId: { userId: athleteId, orgId } } });
    await prisma.user.update({ where: { id: athleteId }, data: { healthConsentAt: null, healthConsentVersion: null } });

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    expect(result).toEqual({ ok: false, reason: "not-member" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  it("refuses an Athlete without health consent, even with Feedback from this Manager already", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    await prisma.user.update({ where: { id: athleteId }, data: { healthConsentAt: null, healthConsentVersion: null } });

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: "Otro" }, NOW);

    expect(result).toEqual({ ok: false, reason: "no-consent" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(1);
  });

  it("refuses a second Feedback from the same Manager to the same Athlete in the same Event", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    const result = await repository.createFeedback(managerId, { eventId, athleteId, body: "Otro" }, NOW);

    expect(result).toEqual({ ok: false, reason: "duplicate" });
    // The first one stays as it was
    const saved = await prisma.feedback.findMany({ where: { athleteId }, select: { body: true } });
    expect(saved).toEqual([{ body: BODY }]);
  });

  // Double click on "send Feedback" (#238, row 9): the second one waits for the Athlete's row
  // (FOR UPDATE) and then the unique index refuses it, whichever arrives first
  it("two Feedback sent at the same time leave one row and one duplicate", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const results = await Promise.all([
      repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW),
      repository.createFeedback(managerId, { eventId, athleteId, body: "Otro" }, NOW),
    ]);

    const saved = await prisma.feedback.findMany({ where: { athleteId }, select: { id: true } });
    expect(saved).toHaveLength(1);
    expect(results).toContainEqual({ ok: true, feedbackId: saved[0].id });
    expect(results).toContainEqual({ ok: false, reason: "duplicate" });
  });
});

describe("PrismaFeedbackRepository.createFeedback when a dependency fails", () => {
  // The real function writes its row with the tx it gets, then the failure: if the row
  // stays, it was written outside the transaction of the Feedback
  it("notify fails: no Feedback and no notification", async () => {
    const failing = new PrismaFeedbackRepository(prisma, {
      notify: async (tx, input) => {
        await notify(tx, input);
        throw new Error("notify failed");
      },
      recordAudit,
    });
    const { managerId, athleteId, eventId } = await createScene();

    await expect(failing.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW)).rejects.toThrow(
      "notify failed",
    );

    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: athleteId } })).toBe(0);
  });

  it("the audit fails: no Feedback, no notification and no audit row", async () => {
    const failing = new PrismaFeedbackRepository(prisma, {
      notify,
      recordAudit: async (tx, entry) => {
        await recordAudit(tx, entry);
        throw new Error("audit failed");
      },
    });
    const { managerId, athleteId, eventId } = await createScene();

    await expect(failing.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW)).rejects.toThrow(
      "audit failed",
    );

    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: athleteId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { actorId: managerId } })).toBe(0);
  });
});

describe("PrismaFeedbackRepository.createFeedback and a consent withdrawal at the same time", () => {
  // Order A
  it("a consent withdrawal that comes first makes createFeedback wait and refuse with no-consent", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const result = await withLockHarness(async (harness) => {
      // G is the withdrawal, as withdrawHealthConsent does it: the Athlete's row first, then the
      // consent to null, and no commit until the test releases it
      const gate = await harness.holdLock("withdrawal", async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${athleteId}::uuid FOR UPDATE`;
        await tx.user.update({ where: { id: athleteId }, data: { healthConsentAt: null, healthConsentVersion: null } });
      });
      const client = harness.client("feedback");
      const operation = harness.track(
        new PrismaFeedbackRepository(client.db, fakeDeps).createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW),
      );

      // Stopped at the Athlete's row, before reading the consent
      await harness.waitUntilWaiting(gate, [{ name: "createFeedback", client, queryFragment: "SELECT health_consent_at" }]);

      gate.release();
      return operation;
    });

    expect(result).toEqual({ ok: false, reason: "no-consent" });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(0);
  });

  // Order B
  it("a consent withdrawal that comes after createFeedback waits for it: the Feedback stays and the Manager stops reading it", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const [created] = await withLockHarness(async (harness) => {
      // G holds the Manager's row: createFeedback stops at the foreign key of manager_id, the last
      // one Postgres checks, with the Athlete's row already locked and the consent already read
      const gate = await harness.holdLock("manager-row", async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${managerId}::uuid FOR UPDATE`;
      });
      // It waits behind G while the test starts the withdrawal: more than Prisma's 5 s by default
      const feedbackClient = harness.client("feedback", { transactionTimeoutMs: 15_000 });
      const creating = harness.track(
        new PrismaFeedbackRepository(feedbackClient.db, fakeDeps).createFeedback(
          managerId,
          { eventId, athleteId, body: BODY },
          NOW,
        ),
      );
      const [feedbackWait] = await harness.waitUntilWaiting(gate, [
        { name: "createFeedback", client: feedbackClient, queryFragment: "INSERT INTO" },
      ]);

      const withdrawalClient = harness.client("withdrawal");
      const withdrawing = harness.track(new PrismaUserRepository(withdrawalClient.db).withdrawHealthConsent(athleteId));
      // It waits for createFeedback, which holds the Athlete's row, and only through it for G
      const [withdrawalWait] = await harness.waitUntilWaiting(gate, [
        { name: "withdrawHealthConsent", client: withdrawalClient, queryFragment: "FOR UPDATE" },
      ]);
      expect(withdrawalWait.blockingChain).toEqual([feedbackWait.pid, gate.pid]);

      gate.release();
      return Promise.all([creating, withdrawing]);
    });

    expect(created).toEqual({ ok: true, feedbackId: expect.any(String) });
    expect(await prisma.feedback.count({ where: { athleteId } })).toBe(1);
    const athlete = await prisma.user.findUniqueOrThrow({ where: { id: athleteId }, select: { healthConsentAt: true } });
    expect(athlete.healthConsentAt).toBeNull();
    expect(await repository.getFeedbackForManager(managerId, eventId, NOW)).toEqual({ ok: true, athletes: [] });
  });
});

// ADR 0004 (#389): users, then events. Sending a message to the Event's chat (#386) locks the
// Athlete's row and then the Event: with the Event first, the two would wait for each other (40P01)
describe("PrismaFeedbackRepository.createFeedback and the lock order of ADR 0004", () => {
  it("waits for the Athlete's row without holding the Event", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const [result, free] = await withLockHarness(async (harness) => {
      // G takes the Athlete's row as the chat does (FOR SHARE), which stops a FOR UPDATE
      const gate = await harness.holdLock("athlete-row", async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${athleteId}::uuid FOR SHARE`;
      });
      const client = harness.client("feedback");
      const creating = harness.track(
        new PrismaFeedbackRepository(client.db, fakeDeps).createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW),
      );
      await harness.waitUntilWaiting(gate, [{ name: "createFeedback", client, queryFragment: "SELECT health_consent_at" }]);

      // The chat's next lock gets the Event at once. NOWAIT fails (55P03) instead of
      // waiting if createFeedback already holds it
      const events = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE NOWAIT`;

      gate.release();
      return Promise.all([creating, events]);
    });

    expect(free).toEqual([{ id: eventId }]);
    expect(result).toEqual({ ok: true, feedbackId: expect.any(String) });
  });
});

describe("Feedback when its Event is deleted", () => {
  // The Events already started, so deleting them tells nobody: the real notify is never called
  const events = new PrismaEventRepository(prisma);

  // Both rows end as (NULL, Athlete, Manager): the unique index must treat each NULL as different
  it("keeps both Feedback when the same Manager wrote to the same Athlete in two Events that are deleted", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    const secondEventId = await addStartedEvent(orgId, athleteId);
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    await repository.createFeedback(managerId, { eventId: secondEventId, athleteId, body: "Otro" }, NOW);

    await events.deleteEvent(orgId, eventId, { kind: "manager" }, NOW);
    const second = await events.deleteEvent(orgId, secondEventId, { kind: "manager" }, NOW);

    expect(second).toEqual({ ok: true });
    const saved = await prisma.feedback.findMany({
      where: { athleteId },
      select: { eventId: true, body: true },
      orderBy: { body: "asc" },
    });
    expect(saved).toEqual([
      { eventId: null, body: BODY },
      { eventId: null, body: "Otro" },
    ]);
  });
});

describe("PrismaFeedbackRepository.getFeedbackForManager", () => {
  it("lists an approved Athlete who has no Feedback yet, with feedback null", async () => {
    const { managerId, athleteId, eventId } = await createScene();

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    // "": addMember gives the Athlete no nick
    expect(result).toEqual({ ok: true, athletes: [{ athleteId, athleteNick: "", feedback: null }] });
  });

  it("shows the Feedback this Manager wrote to the Athlete", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    // createdAt is set by Postgres (now()), not by NOW: taken from the saved row
    const saved = await prisma.feedback.findFirstOrThrow({
      where: { athleteId },
      select: { id: true, body: true, createdAt: true },
    });

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    expect(result).toEqual({ ok: true, athletes: [{ athleteId, athleteNick: "", feedback: saved }] });
  });

  it("does not show the Feedback another Manager of the club wrote", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    const otherManagerId = await addMember(orgId, "manager");
    await repository.createFeedback(otherManagerId, { eventId, athleteId, body: BODY }, NOW);

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    // The Athlete is still listed: this Manager has not written to them yet
    expect(result).toEqual({ ok: true, athletes: [{ athleteId, athleteNick: "", feedback: null }] });
  });

  // The same check as createFeedback, which tests the four reasons: one is enough to show the read uses it
  it("returns not-started for an Event that has not started yet", async () => {
    const { managerId, eventId } = await createScene();
    await prisma.event.update({ where: { id: eventId }, data: { startsAt: LATER } });

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    expect(result).toEqual({ ok: false, reason: "not-started" });
  });

  // Leaving the club once the Event started keeps the approved spot
  it("does not list an Athlete who left the club", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    await prisma.membership.delete({ where: { userId_orgId: { userId: athleteId, orgId } } });

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    expect(result).toEqual({ ok: true, athletes: [] });
  });

  // The Feedback stays saved: the Manager stops seeing it as soon as the consent is withdrawn
  it("does not list an Athlete who withdrew the health consent, even with Feedback", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    await prisma.user.update({ where: { id: athleteId }, data: { healthConsentAt: null, healthConsentVersion: null } });

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    expect(result).toEqual({ ok: true, athletes: [] });
  });

  it.each([{ spot: "pending" }, { spot: "rejected" }] as const)(
    "does not list an Athlete whose spot is $spot",
    async ({ spot }) => {
      const { managerId, athleteId, eventId } = await createScene();
      await prisma.spotRequest.update({
        where: { eventId_userId: { eventId, userId: athleteId } },
        data: { status: spot },
      });

      const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

      expect(result).toEqual({ ok: true, athletes: [] });
    },
  );

  // Oldest Spot Request first, like spotRequests in getEventForManager
  it("lists the Athletes by the date of their Spot Request, oldest first, with their nick", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    // Created second, but asked for the spot before the scene's Athlete, whose spot Postgres dated with now()
    const earlierId = await addMember(orgId, "athlete");
    await prisma.user.update({ where: { id: earlierId }, data: { nick: "Lucía" } });
    await prisma.spotRequest.create({
      data: { eventId, userId: earlierId, status: "approved", createdAt: new Date("2020-01-01T00:00:00.000Z") },
    });

    const result = await repository.getFeedbackForManager(managerId, eventId, NOW);

    expect(result).toEqual({
      ok: true,
      athletes: [
        { athleteId: earlierId, athleteNick: "Lucía", feedback: null },
        { athleteId, athleteNick: "", feedback: null },
      ],
    });
  });

  // A Manager reading health data about another person (#36): one row per Feedback shown,
  // none for an Athlete still without one. Ids only, never the body
  it("records in the audit log each Feedback the Manager reads, without the body", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    const otherAthleteId = await addMember(orgId, "athlete");
    await prisma.spotRequest.create({ data: { eventId, userId: otherAthleteId, status: "approved" } });
    const created = await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);

    await repository.getFeedbackForManager(managerId, eventId, NOW);

    const feedbackId = created.ok ? created.feedbackId : "";
    // Only the reads: createFeedback above left its own row, with action "create"
    const rows = await prisma.auditLog.findMany({
      where: { actorId: managerId, action: "read" },
      select: { actorRole: true, action: true, resource: true, resourceId: true, subjectId: true },
    });
    expect(rows).toEqual([
      { actorRole: "manager", action: "read", resource: "feedback", resourceId: feedbackId, subjectId: athleteId },
    ]);
  });

  // The real function writes its row with the tx it gets, then the failure: if the row
  // stays, it was written outside the transaction of the read
  it("the audit fails: the read fails, returns no data and leaves no audit row", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    const failing = new PrismaFeedbackRepository(prisma, {
      notify,
      recordAudit: async (tx, entry) => {
        await recordAudit(tx, entry);
        throw new Error("audit failed");
      },
    });

    await expect(failing.getFeedbackForManager(managerId, eventId, NOW)).rejects.toThrow("audit failed");

    expect(await prisma.auditLog.count({ where: { actorId: managerId, action: "read" } })).toBe(0);
  });
});

describe("PrismaFeedbackRepository.getFeedbackForAthlete", () => {
  it("the Athlete reads the Feedback a Manager gave them in the Event, with the Manager's nick", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    await prisma.user.update({ where: { id: managerId }, data: { nick: "Marta" } });
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    const saved = await prisma.feedback.findFirstOrThrow({ where: { athleteId }, select: { id: true, createdAt: true } });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    expect(result).toEqual([{ id: saved.id, eventId, managerNick: "Marta", body: BODY, createdAt: saved.createdAt }]);
  });

  it("shows managerNick null when the Manager deleted their account, and keeps the Feedback", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    // Directly, without createFeedback: its audit row would stay behind, because afterEach
    // finds the audit rows through the users that remain and the Manager is deleted
    const saved = await prisma.feedback.create({
      data: { eventId, athleteId, managerId, body: BODY },
      select: { id: true, createdAt: true },
    });
    // SetNull on manager_id: the Feedback stays, without its author
    await prisma.user.delete({ where: { id: managerId } });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    expect(result).toEqual([{ id: saved.id, eventId, managerNick: null, body: BODY, createdAt: saved.createdAt }]);
  });

  it("shows managerNick empty when the Manager has no nick: null is only for a deleted account", async () => {
    // addMember creates users without a nick
    const { managerId, athleteId, eventId } = await createScene();
    await repository.createFeedback(managerId, { eventId, athleteId, body: BODY }, NOW);
    const saved = await prisma.feedback.findFirstOrThrow({ where: { athleteId }, select: { id: true, createdAt: true } });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    expect(result).toEqual([{ id: saved.id, eventId, managerNick: "", body: BODY, createdAt: saved.createdAt }]);
  });

  it("lists the Feedback of several Managers, oldest first", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    const otherManagerId = await addMember(orgId, "manager");
    const older = new Date("2030-01-02T11:00:00.000Z");
    const newer = new Date("2030-01-02T11:30:00.000Z");
    // Directly, to choose createdAt. The newer one goes in first: the order of insertion is the
    // opposite of the order of createdAt, so only an explicit order gives the expected list
    const second = await prisma.feedback.create({
      data: { eventId, athleteId, managerId: otherManagerId, body: "Segundo", createdAt: newer },
      select: { id: true },
    });
    const first = await prisma.feedback.create({
      data: { eventId, athleteId, managerId, body: "Primero", createdAt: older },
      select: { id: true },
    });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    expect(result).toEqual([
      { id: first.id, eventId, managerNick: "", body: "Primero", createdAt: older },
      { id: second.id, eventId, managerNick: "", body: "Segundo", createdAt: newer },
    ]);
  });

  it("does not show the Feedback another Athlete received in the same Event", async () => {
    const { orgId, managerId, athleteId, eventId } = await createScene();
    const otherAthleteId = await addMember(orgId, "athlete");
    const mine = await prisma.feedback.create({
      data: { eventId, athleteId, managerId, body: BODY },
      select: { id: true, createdAt: true },
    });
    // Same Manager and same Event: only athleteId tells them apart
    await prisma.feedback.create({ data: { eventId, athleteId: otherAthleteId, managerId, body: "Para el otro" } });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    expect(result).toEqual([{ id: mine.id, eventId, managerNick: "", body: BODY, createdAt: mine.createdAt }]);
  });

  it("leaves no audit row: the Athlete reads their own data (#36)", async () => {
    const { managerId, athleteId, eventId } = await createScene();
    // Directly: createFeedback would leave its create row for this same Feedback
    const saved = await prisma.feedback.create({ data: { eventId, athleteId, managerId, body: BODY }, select: { id: true } });

    const result = await repository.getFeedbackForAthlete(athleteId, eventId);

    // The read did see the Feedback: no audit row is not because there was nothing to read
    expect(result).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { resourceId: saved.id } })).toBe(0);
  });
});
