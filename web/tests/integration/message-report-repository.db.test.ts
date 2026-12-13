// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PrismaMessageReportRepository, type ReportedChat } from "@/lib/social/message-report-repository";
import {
  runMessageReportRepositoryContract,
  type StoredDecision,
} from "../support/message-report-repository-contract";

const PREFIX = "message-report-repository-";
const repository = new PrismaMessageReportRepository(prisma);
// DMs have nothing to find them by, so the tests keep their ids to delete them
const conversationIds: string[] = [];
let counter = 0;

async function createUser(nick: string): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, nick } });
  return user.id;
}

async function emailOf(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  return user.email;
}

async function createDm(userA: string, userB: string): Promise<string> {
  const conversation = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: userA }, { userId: userB }] } },
  });
  conversationIds.push(conversation.id);
  return conversation.id;
}

// A club named with PREFIX, so afterEach finds it; deleting it removes the
// Event, its chat, messages and reports (Cascade)
async function createEventChat(): Promise<{ conversationId: string; chat: ReportedChat }> {
  const event = await prisma.event.create({
    data: {
      title: "Rodaje del domingo",
      location: "Parque",
      startsAt: new Date("2030-01-02T10:00:00.000Z"),
      organization: { create: { name: `${PREFIX}club-${counter++}`, timezone: "Europe/Madrid" } },
      conversation: { create: { kind: "event" } },
    },
    select: { id: true, title: true, orgId: true, organization: { select: { name: true } }, conversation: { select: { id: true } } },
  });
  return {
    conversationId: event.conversation!.id,
    chat: { kind: "event", eventId: event.id, eventTitle: event.title, orgId: event.orgId, orgName: event.organization.name },
  };
}

async function postMessage(conversationId: string, authorId: string, body: string, at: Date): Promise<bigint> {
  const message = await prisma.message.create({ data: { conversationId, authorId, body, createdAt: at } });
  return message.id;
}

async function withdrawMessage(messageId: bigint, at: Date): Promise<void> {
  await prisma.message.update({ where: { id: messageId }, data: { deletedAt: at } });
}

async function readReports(messageId: bigint): Promise<StoredDecision[]> {
  return prisma.messageReport.findMany({
    where: { messageId },
    orderBy: { reporterId: "asc" },
    select: { reporterId: true, status: true, resolvedAt: true, resolvedById: true },
  });
}

async function readMessageDeletedAt(messageId: bigint): Promise<Date | null> {
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { deletedAt: true } });
  return message?.deletedAt ?? null;
}

afterEach(async () => {
  // Deleting the conversations removes their messages and reports (Cascade)
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  conversationIds.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

runMessageReportRepositoryContract("Prisma", () => ({
  repo: repository,
  createUser,
  emailOf,
  createDm,
  createEventChat,
  postMessage,
  withdrawMessage,
  readReports,
  readMessageDeletedAt,
}));

// What the contract cannot see: onDelete rules, deleted accounts and two
// requests at the same time only exist in the database
describe("PrismaMessageReportRepository", () => {
  const NOW = new Date("2030-01-01T10:00:00.000Z");

  // A DM with one message of the author, reported by the reporter
  async function reportedMessage() {
    const author = await createUser("autora");
    const reporter = await createUser("denunciante");
    const conversationId = await createDm(author, reporter);
    const messageId = await postMessage(conversationId, author, "Insulto", NOW);
    await repository.createReport(messageId, reporter, "harassment", NOW);
    return { author, reporter, messageId };
  }

  it("what the hooks write with their tx rolls back with a failure", async () => {
    const { messageId } = await reportedMessage();
    const admin = await createUser("admin");
    const write = async (tx: Prisma.TransactionClient) => {
      await tx.auditLog.create({
        data: { actorId: admin, actorRole: "admin", action: "read", resource: "message", resourceId: messageId.toString() },
      });
      throw new Error("boom");
    };

    await expect(repository.getReportedConversation(messageId, write)).rejects.toThrow("boom");
    await expect(repository.decideReports(messageId, admin, "dismissed", NOW, write)).rejects.toThrow("boom");

    expect(await prisma.auditLog.count({ where: { actorId: admin } })).toBe(0);
  });

  it("deleting the message deletes its reports (Cascade)", async () => {
    const { messageId } = await reportedMessage();

    await prisma.message.delete({ where: { id: messageId } });

    expect(await prisma.messageReport.count({ where: { messageId } })).toBe(0);
  });

  it("a report stays pending when the reporter deletes the account, without who made it", async () => {
    const { reporter, messageId } = await reportedMessage();

    await prisma.user.delete({ where: { id: reporter } });

    const rows = await repository.listPendingReports();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ messageId, reportCount: 1 });
    const view = await repository.getReportedConversation(messageId);
    expect(view?.reports).toEqual([
      { reporterId: null, reporterNick: null, reason: "harassment", createdAt: NOW },
    ]);
  });

  it("a decision stays when the Admin who made it deletes the account", async () => {
    const { messageId } = await reportedMessage();
    const admin = await createUser("admin");
    await repository.decideReports(messageId, admin, "dismissed", NOW);

    await prisma.user.delete({ where: { id: admin } });

    expect(await readReports(messageId)).toEqual([
      { reporterId: expect.any(String), status: "dismissed", resolvedAt: NOW, resolvedById: null },
    ]);
  });

  it("the row of a message whose author deleted the account has author null", async () => {
    const { author, messageId } = await reportedMessage();

    await prisma.user.delete({ where: { id: author } });

    const rows = await repository.listPendingReports();
    expect(rows).toEqual([expect.objectContaining({ messageId, author: null })]);
  });

  it("two reports of the same user at the same time give one report and one duplicate (#238)", async () => {
    const author = await createUser("autora");
    const reporter = await createUser("denunciante");
    const conversationId = await createDm(author, reporter);
    const messageId = await postMessage(conversationId, author, "Insulto", NOW);

    const results = await Promise.all([
      repository.createReport(messageId, reporter, "spam", NOW),
      repository.createReport(messageId, reporter, "spam", NOW),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, reason: "duplicate" });
    expect(await prisma.messageReport.count({ where: { messageId } })).toBe(1);
  });

  it("a decision does not return a reporter who deleted the account, but still closes the report", async () => {
    const { reporter, messageId } = await reportedMessage();
    const admin = await createUser("admin");
    await prisma.user.delete({ where: { id: reporter } });

    const result = await repository.decideReports(messageId, admin, "dismissed", NOW);

    expect(result).toEqual({ ok: true, closedCount: 1, reporterIds: [] });
  });

  it("two Admins deciding at the same time: one decides, the other gets already-decided (#238)", async () => {
    const { reporter, messageId } = await reportedMessage();
    const first = await createUser("admin-1");
    const second = await createUser("admin-2");

    const results = await Promise.all([
      repository.decideReports(messageId, first, "dismissed", NOW),
      repository.decideReports(messageId, second, "resolved", NOW),
    ]);

    expect(results).toContainEqual({ ok: true, closedCount: 1, reporterIds: [reporter] });
    expect(results).toContainEqual({ ok: false, reason: "already-decided" });
  });
});
