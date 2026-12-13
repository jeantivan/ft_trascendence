// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { lockAccountAndAdmins } from "@/lib/admin/lock-account-and-admins";
import { decideMessageReports, openReportedConversation } from "@/lib/admin/message-reports";
import { PrismaMessageReportRepository } from "@/lib/social/message-report-repository";
import { EVENT_MESSAGE_DELETED_CHANNEL } from "@/lib/realtime/channels";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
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

  // What the hub hands to the SSE streams about one message
  async function listenTo(messageId: string) {
    await ensureListener();
    const received: RealtimeEvent[] = [];
    const unsubscribe = subscribe((event) => {
      if (event.payload.messageId === messageId) received.push(event);
    });
    return { received, unsubscribe };
  }

  // pg_notify arrives on commit; a second, later write marks the point after which nothing is expected
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

  it("resolved in an Event chat: announces the deletion with ids only, never the text", async () => {
    const { admin, orgId, eventId, messageId } = await reportedEventMessage();
    const listener = await listenTo(messageId.toString());
    try {
      await decideMessageReports(repository, { adminId: admin, messageId: messageId.toString(), decision: "resolved", now: NOW });
      await settle();

      expect(listener.received.map((event) => [event.channel, event.payload])).toEqual([
        [EVENT_MESSAGE_DELETED_CHANNEL, { orgId, eventId, messageId: messageId.toString() }],
      ]);
      expect(JSON.stringify(listener.received)).not.toContain("Texto privado");
    } finally {
      listener.unsubscribe();
    }
  });

  it("dismissed, a DM, or a message already withdrawn: announces nothing", async () => {
    const dismissed = await reportedEventMessage();
    const dm = await reportedMessage();
    const withdrawn = await reportedEventMessage();
    await prisma.message.update({ where: { id: withdrawn.messageId }, data: { deletedAt: NOW } });
    const ids = [dismissed.messageId, dm.messageId, withdrawn.messageId].map((id) => id.toString());
    const listeners = await Promise.all(ids.map((id) => listenTo(id)));
    try {
      await decideMessageReports(repository, { adminId: dismissed.admin, messageId: ids[0], decision: "dismissed", now: NOW });
      await decideMessageReports(repository, { adminId: dm.admin, messageId: ids[1], decision: "resolved", now: NOW });
      await decideMessageReports(repository, { adminId: withdrawn.admin, messageId: ids[2], decision: "resolved", now: NOW });
      await settle();

      expect(listeners.map((listener) => listener.received)).toEqual([[], [], []]);
    } finally {
      for (const listener of listeners) listener.unsubscribe();
    }
  });
});
