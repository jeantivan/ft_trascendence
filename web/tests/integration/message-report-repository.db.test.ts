// @vitest-environment node
import { afterAll, afterEach } from "vitest";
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
