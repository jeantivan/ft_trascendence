// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import type { MessageReportStatus, SpotRequestStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { recordAdminAction } from "@/lib/gdpr/record-admin-action";
import { listTemplateSessions, PrismaEventRepository } from "@/lib/events/event-repository";
import { publishEventAttendees } from "@/lib/events/publish-event-attendees";
import { withdrawMemberSpots } from "@/lib/events/withdraw-member-spots";
import { notify, type NotifyInput } from "@/lib/notifications/notify";
import { hasPendingReports } from "@/lib/social/has-pending-reports";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import {
  eventIdOf,
  runEventRepositoryContract,
  SPOT_OPERATIONS,
  type NewSession,
  type SpotOperation,
} from "../support/event-repository-contract";
import { listenToAttendees } from "../support/listen-to-attendees";
import { withLockHarness } from "../support/lock-harness";

// Delegates to the real function; a test replaces it once to make the audit
// write fail, as in organization-repository.db.test.ts
vi.mock("@/lib/gdpr/record-admin-action", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gdpr/record-admin-action")>();
  return { ...actual, recordAdminAction: vi.fn(actual.recordAdminAction) };
});

const PREFIX = "event-repository-";
// For the tests of this file outside the contract
const NOW = new Date("2030-01-01T10:00:00.000Z");
// When the member leaves the club: after NOW and before the Event starts, so a
// removedAt equal to it can only come from withdrawMemberSpots
const LEAVE_AT = new Date("2030-01-01T12:00:00.000Z");
const DATA = {
  title: "Rodaje suave",
  location: "Parque del Retiro",
  startsAt: new Date("2030-01-02T10:00:00.000Z"),
  sessionId: null,
};
// What the fake notify received. One repository for the whole file, so afterEach empties it
const sentNotifications: NotifyInput[] = [];
// What the fake publishEventAttendees received, emptied the same way
const publishedEvents: { orgId: string; eventId: string }[] = [];
// The Events the fake hasPendingReports answers true for, emptied the same way
const pendingReportEvents = new Set<string>();
const repository = new PrismaEventRepository(prisma, {
  // Records the call instead of writing to notifications. null: what the real one
  // returns when it sends nothing; the repository does not look at it
  notify: async (_tx, input) => {
    sentNotifications.push(input);
    return null;
  },
  // Records the call instead of announcing: the real one is tested with the hub
  publishEventAttendees: async (_tx, orgId, eventId) => {
    publishedEvents.push({ orgId, eventId });
  },
  // Answers from the Set instead of reading the reports: the real one is tested below
  hasPendingReports: async (_tx, eventId) => pendingReportEvents.has(eventId),
});
let count = 0;

async function createClub(): Promise<string> {
  const club = await prisma.organization.create({
    // The name is unique: the prefix also lets afterEach find the club
    data: { name: `${PREFIX}${count++}`, timezone: "Europe/Madrid" },
  });
  return club.id;
}

// A real user who is a member of the club (created_by and memberships have foreign keys).
// Without a nick, nick stays null in the database
async function addMember(
  orgId: string,
  role: "manager" | "athlete",
  nick?: string,
): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${PREFIX}${count++}@example.com`,
      nick,
      memberships: { create: { orgId, role } },
    },
  });
  return user.id;
}

// A real Admin: a user with the global role, member of no club
async function addAdmin(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `${PREFIX}${count++}@example.com`, roleGlobal: "admin" },
  });
  return user.id;
}

// A real Session of the club. Type and date are fixed: no rule of the Event looks at them
async function addSession(orgId: string, session: NewSession): Promise<string> {
  const created = await prisma.trainingSession.create({
    data: {
      orgId,
      origin: session.origin,
      athleteId: session.athleteId,
      sessionType: "rodaje",
      scheduledAt: new Date("2030-01-02T10:00:00.000Z"),
    },
  });
  return created.id;
}

// A real row in spot_requests: event_id and user_id must exist (foreign keys).
// The club's deletion in afterEach removes it too (Event → Cascade)
async function addSpotRequest(
  eventId: string,
  userId: string,
  status: SpotRequestStatus,
  createdAt?: Date,
): Promise<void> {
  // createdAt undefined: Prisma leaves it out and Postgres puts now() (@default)
  await prisma.spotRequest.create({ data: { eventId, userId, status, createdAt } });
}

// The user's row in the Event's chat, through the relation: conversations has
// event_id, so no need to know the chat's id
async function chatParticipant(
  eventId: string,
  userId: string,
): Promise<{ removedAt: Date | null } | null> {
  return prisma.conversationParticipant.findFirst({
    where: { userId, conversation: { eventId } },
    select: { removedAt: true },
  });
}

afterEach(async () => {
  // A mockImplementationOnce that no call used must not reach the next test:
  // mockReset drops it and goes back to the real recordAdminAction
  vi.mocked(recordAdminAction).mockReset();
  sentNotifications.length = 0;
  publishedEvents.length = 0;
  pendingReportEvents.clear();
  // audit_log has no foreign key to users: its rows stay behind unless deleted by actor
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: users.map((user) => user.id) } } });
  // Sessions first: a club that has them cannot be deleted (onDelete: Restrict)
  await prisma.trainingSession.deleteMany({
    where: { organization: { name: { startsWith: PREFIX } } },
  });
  // Deleting the club also deletes its Events and memberships (onDelete: Cascade)
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

runEventRepositoryContract("Prisma", () => ({
  repo: repository,
  createClub,
  addManager: (orgId) => addMember(orgId, "manager"),
  addAthlete: (orgId, nick) => addMember(orgId, "athlete", nick),
  addSession,
  addSpotRequest,
  chatParticipant,
  sent: () => sentNotifications,
  published: () => publishedEvents,
  addPendingReport: (eventId) => {
    pendingReportEvents.add(eventId);
  },
}));

// What the contract cannot see: the interface has no read for an Event's chat
describe("PrismaEventRepository.createEvent", () => {
  it("creates the Event with exactly one chat of kind event", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");

    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));

    const chats = await prisma.conversation.findMany({ where: { eventId }, select: { kind: true } });
    expect(chats).toEqual([{ kind: "event" }]);
  });

  it("leaves no Event if its chat cannot be created", async () => {
    // Only this club's chats are rejected: other test files run at the same time
    // on the same database and must not see the trigger
    const club = await prisma.organization.create({
      data: { name: `${PREFIX}reject-chat`, timezone: "Europe/Madrid" },
    });
    const managerId = await addMember(club.id, "manager");
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION test_reject_event_chat() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM events e JOIN organizations o ON o.id = e.org_id
          WHERE e.id = NEW.event_id AND o.name = '${PREFIX}reject-chat'
        ) THEN
          RAISE EXCEPTION 'test: chat rejected';
        END IF;
        RETURN NEW;
      END $$`);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER test_reject_event_chat BEFORE INSERT ON conversations
      FOR EACH ROW EXECUTE FUNCTION test_reject_event_chat()`);

    try {
      await expect(repository.createEvent(club.id, managerId, DATA, NOW)).rejects.toThrow(
        "test: chat rejected",
      );
      // No id to look for: createEvent threw. The range holds DATA.startsAt
      const range = { from: NOW, to: new Date("2030-01-03T00:00:00.000Z") };
      await expect(repository.listEvents(club.id, managerId, range)).resolves.toEqual([]);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_reject_event_chat ON conversations");
      await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_reject_event_chat()");
    }
  });
});

// What the contract cannot see: the interface has no read for audit_log
describe("PrismaEventRepository.deleteEvent", () => {
  it("the Admin's deletion writes one audit row, with ids only", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const adminId = await addAdmin();
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));

    const result = await repository.deleteEvent(orgId, eventId, { kind: "admin", adminId }, NOW);

    expect(result).toEqual({ ok: true });
    const rows = await prisma.auditLog.findMany({
      where: { actorId: adminId },
      select: { actorRole: true, action: true, resource: true, resourceId: true, subjectId: true },
    });
    // No subjectId: an Event is not a person, so the row reaches no one's export
    expect(rows).toEqual([
      { actorRole: "admin", action: "delete", resource: "event", resourceId: eventId, subjectId: null },
    ]);
  });

  // resource_id is a text column, not a uuid one: Postgres keeps an upper-case id as it
  // came, and the row would no longer match the Event's id (review of #241)
  it("the Admin's deletion with the ids in upper case writes them in lower case", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const adminId = await addAdmin();
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));

    await repository.deleteEvent(
      orgId.toUpperCase(),
      eventId.toUpperCase(),
      { kind: "admin", adminId: adminId.toUpperCase() },
      NOW,
    );

    await expect(
      prisma.auditLog.findMany({ where: { actorId: adminId }, select: { actorId: true, resourceId: true } }),
    ).resolves.toEqual([{ actorId: adminId, resourceId: eventId }]);
  });

  it("a Manager's deletion writes no audit row", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));

    await repository.deleteEvent(orgId, eventId, { kind: "manager" }, NOW);

    // Only the Admin is audited (Privacy Policy, section 7)
    await expect(
      prisma.auditLog.count({ where: { resource: "event", resourceId: eventId } }),
    ).resolves.toBe(0);
  });

  it("if the audit write fails, the Event is not deleted", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const adminId = await addAdmin();
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    // What the transaction saw when the audit was written
    const seen: { eventsInTx: number | null } = { eventsInTx: null };
    vi.mocked(recordAdminAction).mockImplementationOnce(async (tx: Prisma.TransactionClient) => {
      seen.eventsInTx = await tx.event.count({ where: { id: eventId } });
      throw new Error("audit write failed");
    });

    await expect(
      repository.deleteEvent(orgId, eventId, { kind: "admin", adminId }, NOW),
    ).rejects.toThrow("audit write failed");

    // Inside the transaction the Event was already gone: the rollback brought it back
    expect(seen.eventsInTx).toBe(0);
    await expect(repository.findEventOrg(eventId)).resolves.toEqual({ id: eventId, orgId });
    await expect(prisma.auditLog.count({ where: { actorId: adminId } })).resolves.toBe(0);
  });

  it("the Admin's deletion of an Event of another club is not-found and writes no audit row", async () => {
    const orgA = await createClub();
    const orgB = await createClub();
    const managerA = await addMember(orgA, "manager");
    const adminId = await addAdmin();
    const eventId = eventIdOf(await repository.createEvent(orgA, managerA, DATA, NOW));

    const result = await repository.deleteEvent(orgB, eventId, { kind: "admin", adminId }, NOW);

    // A deletion that did not happen is not audited
    expect(result).toEqual({ ok: false, reason: "not-found" });
    await expect(prisma.auditLog.count({ where: { actorId: adminId } })).resolves.toBe(0);
    await expect(repository.findEventOrg(eventId)).resolves.toEqual({ id: eventId, orgId: orgA });
  });

  // Invented text: Feedback is health data and real text never goes in a test
  const FEEDBACK_BODY = "feedback de prueba";

  // An Event with everything that hangs from it: a Spot Request, a Feedback and
  // one message in its chat. Then the Manager deletes it
  async function deleteEventWithDependents() {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "approved");
    const feedback = await prisma.feedback.create({
      data: { eventId, athleteId, managerId, body: FEEDBACK_BODY },
    });
    const chat = await prisma.conversation.findUniqueOrThrow({ where: { eventId } });
    await prisma.message.create({ data: { conversationId: chat.id, authorId: managerId, body: "hola" } });

    await repository.deleteEvent(orgId, eventId, { kind: "manager" }, NOW);

    return { eventId, chatId: chat.id, feedbackId: feedback.id };
  }

  it("deleting an Event deletes its chat and the chat's messages", async () => {
    const { chatId } = await deleteEventWithDependents();

    await expect(prisma.conversation.count({ where: { id: chatId } })).resolves.toBe(0);
    await expect(prisma.message.count({ where: { conversationId: chatId } })).resolves.toBe(0);
  });

  it("deleting an Event deletes its Spot Requests", async () => {
    const { eventId } = await deleteEventWithDependents();

    await expect(prisma.spotRequest.count({ where: { eventId } })).resolves.toBe(0);
  });

  it("deleting an Event keeps its Feedback, with the same body and no Event", async () => {
    const { feedbackId } = await deleteEventWithDependents();

    // The Athlete keeps their history (schema: onDelete SetNull)
    const feedback = await prisma.feedback.findUnique({
      where: { id: feedbackId },
      select: { body: true, eventId: true },
    });
    expect(feedback).toEqual({ body: FEEDBACK_BODY, eventId: null });
  });

  // What the contract cannot see: real reports, read by the real hasPendingReports (#352)
  describe("with the real hasPendingReports", () => {
    // The real dependencies, as in production
    const realRepository = new PrismaEventRepository(prisma);

    // A message in the Event's chat and one report of it with that status. No reporter:
    // a report whose reporter deleted the account counts the same (#156)
    async function addReport(eventId: string, status: MessageReportStatus) {
      const chat = await prisma.conversation.findUniqueOrThrow({ where: { eventId } });
      const message = await prisma.message.create({ data: { conversationId: chat.id, body: "hola" } });
      const report = await prisma.messageReport.create({
        data: { messageId: message.id, reason: "spam", status },
      });
      return { chatId: chat.id, reportId: report.id };
    }

    it("an Event with a pending report is pending-reports and keeps its chat and the report", async () => {
      const orgId = await createClub();
      const managerId = await addMember(orgId, "manager");
      const eventId = eventIdOf(await realRepository.createEvent(orgId, managerId, DATA, NOW));
      const { chatId, reportId } = await addReport(eventId, "pending");

      const result = await realRepository.deleteEvent(orgId, eventId, { kind: "manager" }, NOW);

      expect(result).toEqual({ ok: false, reason: "pending-reports" });
      await expect(realRepository.findEventOrg(eventId)).resolves.toEqual({ id: eventId, orgId });
      await expect(prisma.conversation.count({ where: { id: chatId } })).resolves.toBe(1);
      await expect(
        prisma.messageReport.count({ where: { id: reportId, status: "pending" } }),
      ).resolves.toBe(1);
    });

    it("an Event whose reports are all decided is deleted", async () => {
      const orgId = await createClub();
      const managerId = await addMember(orgId, "manager");
      const eventId = eventIdOf(await realRepository.createEvent(orgId, managerId, DATA, NOW));
      await addReport(eventId, "dismissed");
      await addReport(eventId, "resolved");

      const result = await realRepository.deleteEvent(orgId, eventId, { kind: "manager" }, NOW);

      expect(result).toEqual({ ok: true });
      await expect(realRepository.findEventOrg(eventId)).resolves.toBeNull();
    });
  });
});

// What the contract cannot see: a failure halfway, which needs a Postgres trigger
describe("PrismaEventRepository.approveSpot", () => {
  it("leaves the request pending if the Athlete cannot be let into the chat", async () => {
    // Only this club's chats reject participants, as in the test of createEvent
    const club = await prisma.organization.create({
      data: { name: `${PREFIX}reject-participant`, timezone: "Europe/Madrid" },
    });
    const managerId = await addMember(club.id, "manager");
    const athleteId = await addMember(club.id, "athlete");
    const eventId = eventIdOf(await repository.createEvent(club.id, managerId, DATA, NOW));
    await repository.requestSpot(club.id, eventId, athleteId, NOW);
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION test_reject_chat_participant() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM conversations c
          JOIN events e ON e.id = c.event_id
          JOIN organizations o ON o.id = e.org_id
          WHERE c.id = NEW.conversation_id AND o.name = '${PREFIX}reject-participant'
        ) THEN
          RAISE EXCEPTION 'test: participant rejected';
        END IF;
        RETURN NEW;
      END $$`);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER test_reject_chat_participant BEFORE INSERT ON conversation_participants
      FOR EACH ROW EXECUTE FUNCTION test_reject_chat_participant()`);

    try {
      await expect(repository.approveSpot(club.id, eventId, athleteId, NOW)).rejects.toThrow(
        "test: participant rejected",
      );
      // The rollback undid the approval too: no approved spot without its chat
      const view = await repository.getEventForMember(club.id, eventId, athleteId);
      expect(view?.mySpotRequest).toBe("pending");
      await expect(chatParticipant(eventId, athleteId)).resolves.toBeNull();
    } finally {
      await prisma.$executeRawUnsafe(
        "DROP TRIGGER IF EXISTS test_reject_chat_participant ON conversation_participants",
      );
      await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_reject_chat_participant()");
    }
  });
});

// What the contract cannot see: a notify that fails halfway. Only Postgres has a
// transaction to roll back
describe("PrismaEventRepository when notify fails", () => {
  // The real notify writes its row with the tx it gets, then the failure: if the
  // row stays, it was written outside the action's transaction
  const failingRepository = new PrismaEventRepository(prisma, {
    notify: async (tx, input) => {
      await notify(tx, input);
      throw new Error("notify failed");
    },
    publishEventAttendees,
    hasPendingReports,
  });

  it("approveSpot leaves the request pending, nobody in the chat and no notification", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "pending");

    await expect(failingRepository.approveSpot(orgId, eventId, athleteId, NOW)).rejects.toThrow(
      "notify failed",
    );

    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.mySpotRequest).toBe("pending");
    await expect(chatParticipant(eventId, athleteId)).resolves.toBeNull();
    await expect(prisma.notification.count({ where: { userId: athleteId } })).resolves.toBe(0);
  });

  it("cancelEvent leaves the Event not cancelled and no notification", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "approved");

    await expect(failingRepository.cancelEvent(orgId, eventId, NOW)).rejects.toThrow(
      "notify failed",
    );

    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.cancelledAt).toBeNull();
    await expect(prisma.notification.count({ where: { userId: athleteId } })).resolves.toBe(0);
  });

  it("updateEvent leaves the old data and no notification", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "approved");

    // A new title: saving the same data tells nobody, and notify would never run
    await expect(
      failingRepository.updateEvent(orgId, eventId, { ...DATA, title: "Series en pista" }, NOW),
    ).rejects.toThrow("notify failed");

    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.title).toBe("Rodaje suave");
    await expect(prisma.notification.count({ where: { userId: athleteId } })).resolves.toBe(0);
  });

  it("deleteEvent leaves the Event with its Spot Requests and no notification", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "approved");

    await expect(
      failingRepository.deleteEvent(orgId, eventId, { kind: "manager" }, NOW),
    ).rejects.toThrow("notify failed");

    // A deleted Event would give a null view, and the cascade a missing Spot Request
    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.mySpotRequest).toBe("approved");
    await expect(prisma.notification.count({ where: { userId: athleteId } })).resolves.toBe(0);
  });

  it("createEvent leaves no Event, so no chat, and no notification", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    // Someone to tell, or notify would never run
    const athleteId = await addMember(orgId, "athlete");

    await expect(failingRepository.createEvent(orgId, managerId, DATA, NOW)).rejects.toThrow(
      "notify failed",
    );

    // A chat cannot outlive its Event (foreign key with onDelete: Cascade): no Event, no chat
    await expect(prisma.event.count({ where: { orgId } })).resolves.toBe(0);
    await expect(prisma.notification.count({ where: { userId: athleteId } })).resolves.toBe(0);
  });
});

// What the contract cannot see: the number itself, read by the real
// publishEventAttendees in Postgres and received by the hub (#351)
describe("PrismaEventRepository announces the number of attendees", () => {
  // The real dependencies, as in production
  const realRepository = new PrismaEventRepository(prisma);
  // notify fails after the announcement is already in the transaction. The real
  // publishEventAttendees, but it writes down each Event it announces
  const announcedBeforeFailing: string[] = [];
  const failingNotifyRepository = new PrismaEventRepository(prisma, {
    notify: async () => {
      throw new Error("notify failed");
    },
    publishEventAttendees: async (tx, orgId, eventId) => {
      announcedBeforeFailing.push(eventId);
      await publishEventAttendees(tx, orgId, eventId);
    },
    hasPendingReports,
  });
  let listener: ReturnType<typeof listenToAttendees> | undefined;

  beforeAll(async () => {
    await ensureListener();
  });
  afterEach(() => {
    listener?.unsubscribe();
  });
  afterAll(async () => {
    await closeListener();
  });

  it("approving A, approving B and expelling A announce 1, 2 and 1", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteA = await addMember(orgId, "athlete");
    const athleteB = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteA, "pending");
    await addSpotRequest(eventId, athleteB, "pending");
    listener = listenToAttendees();

    await realRepository.approveSpot(orgId, eventId, athleteA, NOW);
    await realRepository.approveSpot(orgId, eventId, athleteB, NOW);
    await realRepository.expelFromEvent(orgId, eventId, athleteA, NOW);

    const announced = await listener.waitForEvent(eventId, 3);
    expect(announced.map((event) => event.payload.approvedCount)).toEqual([1, 2, 1]);
  });

  it("approving an Athlete and that Athlete withdrawing announce 1 and 0", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "pending");
    listener = listenToAttendees();

    await realRepository.approveSpot(orgId, eventId, athleteId, NOW);
    await realRepository.withdrawSpot(orgId, eventId, athleteId, NOW);

    // 0: counted after the withdrawal is written, not before
    const announced = await listener.waitForEvent(eventId, 2);
    expect(announced.map((event) => event.payload.approvedCount)).toEqual([1, 0]);
  });

  it("announces nothing when notify fails and the approval rolls back", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    const otherEventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    await addSpotRequest(eventId, athleteId, "pending");
    await addSpotRequest(otherEventId, athleteId, "pending");
    listener = listenToAttendees();

    await expect(failingNotifyRepository.approveSpot(orgId, eventId, athleteId, NOW)).rejects.toThrow(
      "notify failed",
    );
    // It did announce, before notify: so nothing arriving means the rollback discarded it,
    // not that the announcement was never made
    expect(announcedBeforeFailing).toEqual([eventId]);
    // A committed announcement after it: once this one arrives, the rolled-back one
    // would have arrived before it if it had been sent
    await realRepository.approveSpot(orgId, otherEventId, athleteId, NOW);
    await listener.waitForEvent(otherEventId, 1);

    expect(listener.received.filter((event) => event.payload.eventId === eventId)).toEqual([]);
  });
});

// What the contract cannot see: two transactions at the same time, forced with a
// lock harness as in organization-repository.db.test.ts
describe("PrismaEventRepository at the same time", { timeout: 30_000 }, () => {
  // A club, its Event and an Athlete who has not asked for a spot yet
  async function newEvent() {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    const eventId = eventIdOf(await repository.createEvent(orgId, managerId, DATA, NOW));
    return { orgId, eventId, athleteId };
  }

  // The same, with the Athlete's Spot Request already in that state
  async function startIn(from: SpotOperation["from"]) {
    const { orgId, eventId, athleteId } = await newEvent();
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    if (from === "approved") await repository.approveSpot(orgId, eventId, athleteId, NOW);
    if (from === "withdrawn") await repository.withdrawSpot(orgId, eventId, athleteId, NOW);
    return { orgId, eventId, athleteId };
  }

  // R5
  it.each(SPOT_OPERATIONS)("$name waits for a lock on the Event", async ({ name, run, from, to }) => {
    const { orgId, eventId, athleteId } = await startIn(from);

    const result = await withLockHarness(async (harness) => {
      // G holds the Event row, as another transition of the same Event would
      const gate = await harness.holdLock("gate", (tx) =>
        tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`,
      );
      const client = harness.client("operation");
      const operation = harness.track(
        run(new PrismaEventRepository(client.db), orgId, eventId, athleteId, NOW),
      );

      // Stopped at the Event, before reading anything that G could still change
      await harness.waitUntilWaiting(gate, [{ name, client, queryFragment: "FROM events" }]);

      gate.release();
      return operation;
    });

    expect(result).toEqual({ ok: true, changed: true });
    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.mySpotRequest).toBe(to);
  });

  // R3
  it("approving and rejecting the same request at once: one wins and the other is status-changed", async () => {
    const { orgId, eventId, athleteId } = await startIn("pending");

    const [approved, rejected] = await withLockHarness(async (harness) => {
      const gate = await harness.holdLock("gate", (tx) =>
        tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`,
      );
      const approver = harness.client("approve");
      const rejecter = harness.client("reject");
      const approve = harness.track(
        new PrismaEventRepository(approver.db).approveSpot(orgId, eventId, athleteId, NOW),
      );
      const reject = harness.track(
        new PrismaEventRepository(rejecter.db).rejectSpot(orgId, eventId, athleteId, NOW),
      );

      // Both stopped at the Event, before either has read the request
      await harness.waitUntilWaiting(gate, [
        { name: "approve", client: approver, queryFragment: "FROM events" },
        { name: "reject", client: rejecter, queryFragment: "FROM events" },
      ]);

      gate.release();
      return Promise.all([approve, reject]);
    });

    // Which one goes first is up to Postgres: the test accepts either
    const STATUS_CHANGED = { ok: false, reason: "status-changed" };
    expect([approved, rejected]).toContainEqual({ ok: true, changed: true });
    expect([approved, rejected]).toContainEqual(STATUS_CHANGED);
    // The state is the winner's: the loser wrote nothing over it
    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    const participant = await chatParticipant(eventId, athleteId);
    if (rejected.ok) {
      expect(view?.mySpotRequest).toBe("rejected");
      expect(participant).toBeNull();
    } else {
      expect(view?.mySpotRequest).toBe("approved");
      expect(participant).toEqual({ removedAt: null });
    }
  });

  // R4
  it("asking for a spot while the Event is being cancelled gives cancelled once the cancellation commits", async () => {
    const { orgId, eventId, athleteId } = await newEvent();

    const result = await withLockHarness(async (harness) => {
      // G is a cancellation that has not committed yet: an UPDATE locks the row too
      const gate = await harness.holdLock("cancel", (tx) =>
        tx.event.update({ where: { id: eventId }, data: { cancelledAt: NOW } }),
      );
      const client = harness.client("request");
      const request = harness.track(
        new PrismaEventRepository(client.db).requestSpot(orgId, eventId, athleteId, NOW),
      );

      await harness.waitUntilWaiting(gate, [{ name: "request", client, queryFragment: "FROM events" }]);

      // G commits: the operation gets the lock and reads the cancelled Event
      gate.release();
      return request;
    });

    expect(result).toEqual({ ok: false, reason: "cancelled" });
    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.mySpotRequest).toBeNull();
  });

  // R6
  it("two requests of the same Athlete at once: one creates it, the other changes nothing", async () => {
    const { orgId, eventId, athleteId } = await newEvent();

    const results = await withLockHarness(async (harness) => {
      const gate = await harness.holdLock("gate", (tx) =>
        tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`,
      );
      const first = harness.client("request-1");
      const second = harness.client("request-2");
      const requests = [first, second].map((client) =>
        harness.track(new PrismaEventRepository(client.db).requestSpot(orgId, eventId, athleteId, NOW)),
      );

      await harness.waitUntilWaiting(gate, [
        { name: "request 1", client: first, queryFragment: "FROM events" },
        { name: "request 2", client: second, queryFragment: "FROM events" },
      ]);

      gate.release();
      // Promise.all rejects if either throws: a P2002 (duplicate key) fails the test here
      return Promise.all(requests);
    });

    expect(results).toContainEqual({ ok: true, changed: true });
    expect(results).toContainEqual({ ok: true, changed: false });
    const view = await repository.getEventForMember(orgId, eventId, athleteId);
    expect(view?.mySpotRequest).toBe("pending");
  });
});

describe("withdrawMemberSpots", () => {
  // A club with its Manager and an Athlete, and an Event of the club. startsAt:
  // the one of DATA unless the test needs another
  async function newClub() {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const athleteId = await addMember(orgId, "athlete");
    return { orgId, managerId, athleteId };
  }
  async function newEventIn(orgId: string, managerId: string, startsAt = DATA.startsAt) {
    return eventIdOf(await repository.createEvent(orgId, managerId, { ...DATA, startsAt }, NOW));
  }
  // The member leaves the club at LEAVE_AT, inside a transaction as #150 will do
  function leave(orgId: string, userId: string): Promise<number> {
    return prisma.$transaction((tx) => withdrawMemberSpots(tx, orgId, userId, LEAVE_AT));
  }
  async function statusOf(orgId: string, eventId: string, userId: string) {
    return (await repository.getEventForMember(orgId, eventId, userId))?.mySpotRequest;
  }

  it("withdraws the pending and the approved request and takes the member out of the chat", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const pendingEventId = await newEventIn(orgId, managerId);
    const approvedEventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, pendingEventId, athleteId, NOW);
    await repository.requestSpot(orgId, approvedEventId, athleteId, NOW);
    await repository.approveSpot(orgId, approvedEventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(2);
    await expect(statusOf(orgId, pendingEventId, athleteId)).resolves.toBe("withdrawn");
    await expect(statusOf(orgId, approvedEventId, athleteId)).resolves.toBe("withdrawn");
    // Still a participant, so they can read the history, but no longer writing
    await expect(chatParticipant(approvedEventId, athleteId)).resolves.toEqual({
      removedAt: LEAVE_AT,
    });
    // Never admitted: no row is created for them
    await expect(chatParticipant(pendingEventId, athleteId)).resolves.toBeNull();
  });

  it("leaves an Event that has already started as it was", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    // Between NOW and LEAVE_AT: createEvent accepts it, and at LEAVE_AT it has started
    const eventId = await newEventIn(orgId, managerId, new Date("2030-01-01T11:00:00.000Z"));
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    await repository.approveSpot(orgId, eventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(0);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("approved");
    await expect(chatParticipant(eventId, athleteId)).resolves.toEqual({ removedAt: null });
  });

  it("leaves a cancelled Event as it was", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const eventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    await repository.cancelEvent(orgId, eventId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(0);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("pending");
  });

  it("leaves a rejected request rejected", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const eventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    await repository.rejectSpot(orgId, eventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(0);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("rejected");
  });

  it("leaves a withdrawn request and its chat row as they were", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const eventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    await repository.approveSpot(orgId, eventId, athleteId, NOW);
    await repository.withdrawSpot(orgId, eventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(0);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("withdrawn");
    await expect(chatParticipant(eventId, athleteId)).resolves.toEqual({ removedAt: NOW });
  });

  it("keeps when an Athlete who asked again had left the chat", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const eventId = await newEventIn(orgId, managerId);
    // Admitted, withdrawn at NOW and pending again: the chat row has removedAt = NOW
    await repository.requestSpot(orgId, eventId, athleteId, NOW);
    await repository.approveSpot(orgId, eventId, athleteId, NOW);
    await repository.withdrawSpot(orgId, eventId, athleteId, NOW);
    await repository.requestSpot(orgId, eventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(1);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("withdrawn");
    // Still the moment they left the first time, not LEAVE_AT
    await expect(chatParticipant(eventId, athleteId)).resolves.toEqual({ removedAt: NOW });
  });

  it("leaves another Athlete of the same Event as they were", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const otherId = await addMember(orgId, "athlete");
    const eventId = await newEventIn(orgId, managerId);
    for (const userId of [athleteId, otherId]) {
      await repository.requestSpot(orgId, eventId, userId, NOW);
      await repository.approveSpot(orgId, eventId, userId, NOW);
    }

    await expect(leave(orgId, athleteId)).resolves.toBe(1);
    await expect(statusOf(orgId, eventId, otherId)).resolves.toBe("approved");
    await expect(chatParticipant(eventId, otherId)).resolves.toEqual({ removedAt: null });
  });

  it("leaves the member's requests in another club as they were", async () => {
    const { orgId, athleteId } = await newClub();
    // The same Athlete is also a member of a second club, with a pending request there
    const other = await newClub();
    await prisma.membership.create({ data: { orgId: other.orgId, userId: athleteId, role: "athlete" } });
    const eventId = await newEventIn(other.orgId, other.managerId);
    await repository.requestSpot(other.orgId, eventId, athleteId, NOW);

    await expect(leave(orgId, athleteId)).resolves.toBe(0);
    await expect(statusOf(other.orgId, eventId, athleteId)).resolves.toBe("pending");
  });

  it("leaves nothing behind if the caller's transaction rolls back", async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const pendingEventId = await newEventIn(orgId, managerId);
    const approvedEventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, pendingEventId, athleteId, NOW);
    await repository.requestSpot(orgId, approvedEventId, athleteId, NOW);
    await repository.approveSpot(orgId, approvedEventId, athleteId, NOW);

    // As #150 would if something after it failed: the throw rolls everything back
    await expect(
      prisma.$transaction(async (tx) => {
        await withdrawMemberSpots(tx, orgId, athleteId, LEAVE_AT);
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");

    await expect(statusOf(orgId, pendingEventId, athleteId)).resolves.toBe("pending");
    await expect(statusOf(orgId, approvedEventId, athleteId)).resolves.toBe("approved");
    await expect(chatParticipant(approvedEventId, athleteId)).resolves.toEqual({ removedAt: null });
  });

  // What the contract cannot see, as in "PrismaEventRepository at the same time"
  it("waits for a rejection in progress and leaves the request rejected", { timeout: 30_000 }, async () => {
    const { orgId, managerId, athleteId } = await newClub();
    const eventId = await newEventIn(orgId, managerId);
    await repository.requestSpot(orgId, eventId, athleteId, NOW);

    const withdrawn = await withLockHarness(async (harness) => {
      // G is a rejectSpot that has not committed yet: it holds the Event and has
      // already written rejected, which no one else sees until the commit
      const gate = await harness.holdLock("reject", async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`;
        await tx.spotRequest.update({
          where: { eventId_userId: { eventId, userId: athleteId } },
          data: { status: "rejected" },
        });
      });
      const client = harness.client("leave");
      const leaving = harness.track(
        client.db.$transaction((tx) => withdrawMemberSpots(tx, orgId, athleteId, LEAVE_AT)),
      );

      // Stopped at the Event, before reading the request that G is changing
      await harness.waitUntilWaiting(gate, [{ name: "leave", client, queryFragment: "FROM events" }]);

      gate.release();
      return leaving;
    });

    // A rejection is final (CONTEXT.md): leaving the club does not turn it into withdrawn
    expect(withdrawn).toBe(0);
    await expect(statusOf(orgId, eventId, athleteId)).resolves.toBe("rejected");
  });
});

// The options of the /events form (#349). Which Sessions can be linked (linkableSessions) is
// checked by the contract's invalid-session tests; here, what only this read does
describe("listTemplateSessions", () => {
  it("lists the club's Template Sessions from the given day, by date, with their Group's name", async () => {
    const orgId = await createClub();
    const group = await prisma.group.create({ data: { orgId, name: "Grupo Norte" } });
    // The club's midnight, as getEventsPage gives it
    const from = new Date("2030-01-02T23:00:00.000Z");
    // Created out of date order: the order must come from the query, not from the insert
    const later = await prisma.trainingSession.create({
      // Without a Group, as one left by a deleted Group (#310)
      data: { orgId, origin: "template", sessionType: "tirada_larga", scheduledAt: new Date("2030-01-05T23:00:00.000Z") },
    });
    const sameDay = await prisma.trainingSession.create({
      // Exactly on from: still valid, a Session is a day
      data: { orgId, origin: "template", sessionType: "rodaje", groupId: group.id, scheduledAt: from },
    });
    // The day before: out
    await prisma.trainingSession.create({
      data: { orgId, origin: "template", sessionType: "rodaje", groupId: group.id, scheduledAt: new Date("2030-01-01T23:00:00.000Z") },
    });

    await expect(listTemplateSessions(orgId, from)).resolves.toEqual([
      { id: sameDay.id, scheduledAt: from, sessionType: "rodaje", groupName: "Grupo Norte" },
      { id: later.id, scheduledAt: new Date("2030-01-05T23:00:00.000Z"), sessionType: "tirada_larga", groupName: null },
    ]);
  });

  // Editing an Event linked to a Session before today (#350): without it among the options,
  // saving the title alone would leave the Event without Template Session
  it("adds the Session of includeId even before from, once and in date order", async () => {
    const orgId = await createClub();
    const from = new Date("2030-01-02T23:00:00.000Z");
    const after = await prisma.trainingSession.create({
      data: { orgId, origin: "template", sessionType: "rodaje", scheduledAt: new Date("2030-01-04T23:00:00.000Z") },
    });
    const linked = await prisma.trainingSession.create({
      data: { orgId, origin: "template", sessionType: "intervalos", scheduledAt: new Date("2029-12-20T23:00:00.000Z") },
    });
    // Also before from, but not the one asked for: still out
    await prisma.trainingSession.create({
      data: { orgId, origin: "template", sessionType: "rodaje", scheduledAt: new Date("2029-12-21T23:00:00.000Z") },
    });

    const sessions = await listTemplateSessions(orgId, from, linked.id);

    expect(sessions.map((session) => session.id)).toEqual([linked.id, after.id]);
  });

  it("does not repeat the Session of includeId when it is already from from on", async () => {
    const orgId = await createClub();
    const from = new Date("2030-01-02T23:00:00.000Z");
    const linked = await prisma.trainingSession.create({
      data: { orgId, origin: "template", sessionType: "rodaje", scheduledAt: new Date("2030-01-04T23:00:00.000Z") },
    });

    const sessions = await listTemplateSessions(orgId, from, linked.id);

    expect(sessions.map((session) => session.id)).toEqual([linked.id]);
  });
});
