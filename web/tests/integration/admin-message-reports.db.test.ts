// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { lockAccountAndAdmins } from "@/lib/admin/lock-account-and-admins";
import { decideMessageReports, openReportedConversation } from "@/lib/admin/message-reports";
import { PrismaMessageReportRepository, type MessageReportRepository } from "@/lib/social/message-report-repository";
import { EVENT_MESSAGE_DELETED_CHANNEL } from "@/lib/realtime/channels";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { publish } from "@/lib/realtime/publish";
import { withLockHarness, type Gate } from "../support/lock-harness";

const PREFIX = "admin-message-reports-";
const NOW = new Date("2030-01-01T10:00:00.000Z");
const repository = new PrismaMessageReportRepository(prisma);
const conversationIds: string[] = [];
let counter = 0;

async function createUser(nick: string): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, nick } });
  return user.id;
}

// A DM with a message of the author, reported by the reporter. The other author wrote too
async function reportedMessage() {
  const admin = await createUser("admin");
  const author = await createUser("autora");
  const reporter = await createUser("denunciante");
  const conversation = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: author }, { userId: reporter }] } },
  });
  conversationIds.push(conversation.id);
  await prisma.message.create({
    data: { conversationId: conversation.id, authorId: reporter, body: "Contexto", createdAt: new Date(NOW.getTime() - 1000) },
  });
  const message = await prisma.message.create({
    data: { conversationId: conversation.id, authorId: author, body: "Insulto", createdAt: NOW },
  });
  await repository.createReport(message.id, reporter, "harassment", NOW);
  return { admin, author, reporter, messageId: message.id };
}

function auditRows(adminId: string) {
  return prisma.auditLog.findMany({
    where: { actorId: adminId },
    select: { action: true, resource: true, resourceId: true, subjectId: true, actorRole: true },
    orderBy: { subjectId: "asc" },
  });
}

function noticesOf(userId: string) {
  return prisma.notification.findMany({ where: { userId }, select: { type: true, payload: true } });
}

afterEach(async () => {
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  // Deleting the club removes its Event, the chat, its messages and reports (Cascade)
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  // Only this file's rows: the Admins it created. audit_log has no foreign key to users
  const users = await prisma.user.findMany({ where: { email: { startsWith: PREFIX } }, select: { id: true } });
  const ids = users.map((user) => user.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { subjectId: { in: ids } }] } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  conversationIds.length = 0;
});
afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

describe("Integration: openReportedConversation", () => {
  it("writes one read row per author with an account, ids only", async () => {
    const { admin, author, reporter, messageId } = await reportedMessage();

    const conversation = await openReportedConversation(repository, { adminId: admin, messageId: messageId.toString() });

    expect(conversation?.messages).toHaveLength(2);
    const rows = await auditRows(admin);
    expect(rows.map((row) => row.subjectId).sort()).toEqual([author, reporter].sort());
    for (const row of rows) {
      expect(row).toMatchObject({ action: "read", resource: "message", resourceId: messageId.toString(), actorRole: "admin" });
    }
  });

  it("writes nothing when there is no pending report, or the id is not a message id", async () => {
    const { admin, messageId } = await reportedMessage();
    await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "dismissed", now: NOW });
    await prisma.auditLog.deleteMany({ where: { actorId: admin } });

    expect(await openReportedConversation(repository, { adminId: admin, messageId: messageId.toString() })).toBeNull();
    expect(await openReportedConversation(repository, { adminId: admin, messageId: "abc" })).toBeNull();
    expect(await openReportedConversation(repository, { adminId: admin, messageId: "99999999999999999999" })).toBeNull();
    expect(await auditRows(admin)).toEqual([]);
  });
});

describe("Integration: decideMessageReports", () => {
  it("dismissed: audit update, the reporter is told, the author is not, the message stays", async () => {
    const { admin, author, reporter, messageId } = await reportedMessage();

    const result = await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "dismissed", now: NOW });

    expect(result).toMatchObject({ ok: true, closedCount: 1 });
    expect(await auditRows(admin)).toEqual([
      { action: "update", resource: "message", resourceId: messageId.toString(), subjectId: author, actorRole: "admin" },
    ]);
    expect(await noticesOf(reporter)).toEqual([{ type: "message_report_dismissed", payload: { messageId: messageId.toString() } }]);
    expect(await noticesOf(author)).toEqual([]);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).deletedAt).toBeNull();
  });

  it("resolved: audit delete, the reporter and the author are told, the message is withdrawn", async () => {
    const { admin, author, reporter, messageId } = await reportedMessage();

    await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });

    expect(await auditRows(admin)).toEqual([
      { action: "delete", resource: "message", resourceId: messageId.toString(), subjectId: author, actorRole: "admin" },
    ]);
    expect(await noticesOf(reporter)).toEqual([{ type: "message_report_resolved", payload: { messageId: messageId.toString() } }]);
    expect(await noticesOf(author)).toEqual([{ type: "message_withdrawn", payload: { messageId: messageId.toString() } }]);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).deletedAt).toEqual(NOW);
  });

  it("an author who deleted the account: the decision is recorded without a subject and nobody else breaks", async () => {
    const { admin, author, reporter, messageId } = await reportedMessage();
    await prisma.user.delete({ where: { id: author } });

    await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });

    expect(await auditRows(admin)).toEqual([
      { action: "delete", resource: "message", resourceId: messageId.toString(), subjectId: null, actorRole: "admin" },
    ]);
    expect(await noticesOf(reporter)).toHaveLength(1);
  });

  it("a second decision on the same message is already-decided and writes nothing more", async () => {
    const { admin, messageId } = await reportedMessage();
    await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "dismissed", now: NOW });

    const second = await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });

    expect(second).toEqual({ ok: false, reason: "already-decided" });
    expect(await auditRows(admin)).toHaveLength(1);
  });

  it("two Admins deciding at once: one wins, one audit row, one notice", async () => {
    const { admin, reporter, messageId } = await reportedMessage();
    const other = await createUser("admin-2");

    const results = await Promise.all([
      decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW }),
      decideMessageReports(repository, { adminId: other, messageId: messageId.toString(), decision: "resolved", now: NOW }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "already-decided" }]);
    expect(await noticesOf(reporter)).toHaveLength(1);
  });

  // ADR 0004 order: users first. Account deletion locks the user rows (the target and every
  // Admin) and then detaches the reporter from its reports (SetNull); the decision used to lock
  // the report rows and then, when it notified, the reporter's user row. The decision now locks
  // the reporters and the author first, so it waits in FROM users, as the ADR says the second
  // operation does. The interleaving is forced here
  it("the reporter's account deletion and the decision cross: no deadlock", async () => {
    const { admin, reporter, messageId } = await reportedMessage();
    // A real Admin: the deletion locks every Admin row too, and the decision writes resolved_by_id
    await prisma.user.update({ where: { id: admin }, data: { roleGlobal: "admin" } });

    const outcomes = await withLockHarness(async (harness) => {
      // G is the deletion as deleteLockedAccount starts it: lockAccountAndAdmins first. It does
      // not delete the row until the test lets it, so the decision gets to its notice first
      const deletionClient = harness.client("deletion", { transactionTimeoutMs: 15_000 });
      let letDelete!: () => void;
      const mayDelete = new Promise<void>((resolve) => (letDelete = resolve));
      let reportPid!: (pid: number) => void;
      const locked = new Promise<number>((resolve) => (reportPid = resolve));
      const deleting = harness.track(
        deletionClient.db.$transaction(async (tx) => {
          await lockAccountAndAdmins(tx, reporter);
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          reportPid(pid);
          await mayDelete;
          await tx.user.delete({ where: { id: reporter } });
        }),
      );
      try {
        const gate: Gate = {
          pid: await Promise.race([locked, deleting.then(() => Promise.reject(new Error("deletion ended early")))]),
          applicationName: deletionClient.applicationName,
          release: letDelete,
          failure: () => undefined,
        };
        const decisionClient = harness.client("decision", { transactionTimeoutMs: 15_000 });
        const deciding = harness.track(
          decideMessageReports(new PrismaMessageReportRepository(decisionClient.db), {
            adminId: admin,
            messageId: messageId.toString(),
            decision: "resolved",
            now: NOW,
          }),
        );
        // The decision waits for the reporter's user row, held by G, before touching any report row
        await harness.waitUntilWaiting(gate, [{ name: "decision", client: decisionClient, queryFragment: "FROM users" }]);

        // G now goes for the report rows (SetNull): the decision holds none yet
        letDelete();
        return await Promise.allSettled([deciding, deleting]);
      } finally {
        letDelete();
      }
    });

    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        expect(String(outcome.reason)).not.toMatch(/deadlock|40P01/i);
      }
    }
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("the decision starts first with adminId < reporterId and deletion follows: no deadlock", async () => {
    const [admin, reporter] = [await createUser("u1"), await createUser("u2")].sort();
    await prisma.user.update({ where: { id: admin }, data: { roleGlobal: "admin" } });
    const author = await createUser("autora");
    const conversation = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: author }, { userId: reporter }] } },
    });
    conversationIds.push(conversation.id);
    const message = await prisma.message.create({
      data: { conversationId: conversation.id, authorId: author, body: "Insulto", createdAt: NOW },
    });
    await repository.createReport(message.id, reporter, "harassment", NOW);

    const outcomes = await withLockHarness(async (harness) => {
      const decisionClient = harness.client("decision", { transactionTimeoutMs: 15_000 });
      let letFinishDecision!: () => void;
      const mayFinishDecision = new Promise<void>((resolve) => (letFinishDecision = resolve));
      let reportPid!: (pid: number) => void;
      const locked = new Promise<number>((resolve) => (reportPid = resolve));
      const deciding = harness.track(
        new PrismaMessageReportRepository(decisionClient.db).decideReports(
          message.id,
          admin,
          "resolved",
          NOW,
          async (tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
            reportPid(pid);
            await mayFinishDecision;
          },
        ),
      );
      try {
        const gate: Gate = {
          pid: await Promise.race([locked, deciding.then(() => Promise.reject(new Error("decision ended early")))]),
          applicationName: decisionClient.applicationName,
          release: letFinishDecision,
          failure: () => undefined,
        };
        const deletionClient = harness.client("deletion", { transactionTimeoutMs: 15_000 });
        const deleting = harness.track(
          deletionClient.db.$transaction(async (tx) => {
            await lockAccountAndAdmins(tx, reporter);
            await tx.user.delete({ where: { id: reporter } });
          }),
        );
        // deletion locks adminId (< reporterId) first in lockAccountAndAdmins and waits for decision's FOR KEY SHARE
        await harness.waitUntilWaiting(gate, [{ name: "deletion", client: deletionClient, queryFragment: "FROM users" }]);

        letFinishDecision();
        return await Promise.allSettled([deciding, deleting]);
      } finally {
        letFinishDecision();
      }
    });

    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        expect(String(outcome.reason)).not.toMatch(/deadlock|40P01/i);
      }
    }
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
  });
});

// The live notice of a withdrawal (#337): open chats of the Event stop showing the text
describe("Integration: decideMessageReports live notice", () => {
  // A message of the chat of an Event, reported by another member
  async function reportedEventMessage() {
    const admin = await createUser("admin");
    const author = await createUser("autora");
    const reporter = await createUser("denunciante");
    const event = await prisma.event.create({
      data: {
        title: "Rodaje del domingo",
        location: "Parque",
        startsAt: new Date("2030-01-02T10:00:00.000Z"),
        organization: { create: { name: `${PREFIX}club-${counter++}`, timezone: "Europe/Madrid" } },
        conversation: { create: { kind: "event" } },
      },
      select: { id: true, orgId: true, conversation: { select: { id: true } } },
    });
    const message = await prisma.message.create({
      data: { conversationId: event.conversation!.id, authorId: author, body: "Texto privado", createdAt: NOW },
    });
    await repository.createReport(message.id, reporter, "spam", NOW);
    return { admin, orgId: event.orgId, eventId: event.id, messageId: message.id };
  }

  // What the hub hands to the SSE streams about one message. flush() waits until everything
  // announced so far has arrived: pg_notify delivers in commit order, so a sentinel that comes
  // back means any earlier notice would already be in `received`. No fixed sleep
  async function listenTo(messageId: string) {
    await ensureListener();
    // The listener looks the recipients up, so the sentinel names a real Event of its own
    const sentinelEvent = await prisma.event.create({
      data: {
        title: "Sentinel",
        location: "Parque",
        startsAt: new Date("2030-01-02T10:00:00.000Z"),
        organization: { create: { name: `${PREFIX}club-${counter++}`, timezone: "Europe/Madrid" } },
      },
      select: { id: true, orgId: true },
    });
    const sentinelMessageId = `sentinel-${messageId}`;
    const received: RealtimeEvent[] = [];
    let sentinelSeen = false;
    const unsubscribe = subscribe((event) => {
      if (event.payload.messageId === sentinelMessageId) sentinelSeen = true;
      else if (event.payload.messageId === messageId) received.push(event);
    });
    async function flush() {
      sentinelSeen = false;
      await prisma.$transaction((tx) =>
        publish(tx, EVENT_MESSAGE_DELETED_CHANNEL, { orgId: sentinelEvent.orgId, eventId: sentinelEvent.id, messageId: sentinelMessageId }),
      );
      const deadline = Date.now() + 5000;
      while (!sentinelSeen) {
        if (Date.now() > deadline) throw new Error("the sentinel notice never arrived");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    return { received, unsubscribe, flush };
  }

  it("resolved in an Event chat: announces the deletion with ids only, never the text", async () => {
    const { admin, orgId, eventId, messageId } = await reportedEventMessage();
    const listener = await listenTo(messageId.toString());
    try {
      await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });
      await listener.flush();

      expect(listener.received.map((event) => [event.channel, event.payload])).toEqual([
        [EVENT_MESSAGE_DELETED_CHANNEL, { orgId, eventId, messageId: messageId.toString() }],
      ]);
      expect(JSON.stringify(listener.received)).not.toContain("Texto privado");
    } finally {
      listener.unsubscribe();
    }
  });

  // One case per condition of the notice, so a failure names the one that broke
  it("dismissed: announces nothing, the message stays", async () => {
    const { admin, messageId } = await reportedEventMessage();
    const listener = await listenTo(messageId.toString());
    try {
      await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "dismissed", now: NOW });
      await listener.flush();

      expect(listener.received).toEqual([]);
    } finally {
      listener.unsubscribe();
    }
  });

  it("resolved in a DM: announces nothing (a DM has no live notice)", async () => {
    const { admin, messageId } = await reportedMessage();
    const listener = await listenTo(messageId.toString());
    try {
      await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });
      await listener.flush();

      expect(listener.received).toEqual([]);
    } finally {
      listener.unsubscribe();
    }
  });

  it("resolved on a message already withdrawn: announces nothing", async () => {
    const { admin, messageId } = await reportedEventMessage();
    await prisma.message.update({ where: { id: messageId }, data: { deletedAt: NOW } });
    const listener = await listenTo(messageId.toString());
    try {
      await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });
      await listener.flush();

      expect(listener.received).toEqual([]);
    } finally {
      listener.unsubscribe();
    }
  });

  // The repository runs the real hook, publish included, and then fails: the transaction rolls
  // back, so pg_notify never fires and nothing else is left behind
  it("a failure after the notice is published: nothing is announced and nothing is written", async () => {
    const { admin, messageId } = await reportedEventMessage();
    const failingAfterHook: MessageReportRepository = {
      createReport: (...args) => repository.createReport(...args),
      listPendingReports: () => repository.listPendingReports(),
      getReportedConversation: (...args) => repository.getReportedConversation(...args),
      decideReports: (id, adminId, decision, now, afterWrite) =>
        repository.decideReports(id, adminId, decision, now, async (tx, closed) => {
          await afterWrite?.(tx, closed);
          throw new Error("failure after the hook");
        }),
    };
    const listener = await listenTo(messageId.toString());
    try {
      await expect(
        decideMessageReports(failingAfterHook, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW }),
      ).rejects.toThrow("failure after the hook");
      await listener.flush();

      expect(listener.received).toEqual([]);
      expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).deletedAt).toBeNull();
      expect(await prisma.messageReport.count({ where: { messageId, status: "pending" } })).toBe(1);
      expect(await auditRows(admin)).toEqual([]);
    } finally {
      listener.unsubscribe();
    }
  });
});
