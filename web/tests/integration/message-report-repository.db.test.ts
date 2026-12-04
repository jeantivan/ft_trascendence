// @vitest-environment node
import { afterAll, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { PrismaMessageReportRepository } from "@/lib/social/message-report-repository";
import { runMessageReportRepositoryContract } from "../support/message-report-repository-contract";

const PREFIX = "message-report-repository-";
const repository = new PrismaMessageReportRepository(prisma);
// DMs have nothing to find them by, so the tests keep their ids to delete them
const conversationIds: string[] = [];
let counter = 0;

async function createUser(nick: string): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, nick } });
  return user.id;
}

async function createDm(userA: string, userB: string): Promise<string> {
  const conversation = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: userA }, { userId: userB }] } },
  });
  conversationIds.push(conversation.id);
  return conversation.id;
}

async function postMessage(conversationId: string, authorId: string, body: string, at: Date): Promise<bigint> {
  const message = await prisma.message.create({ data: { conversationId, authorId, body, createdAt: at } });
  return message.id;
}

afterEach(async () => {
  // Deleting the conversations removes their messages and reports (Cascade)
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  conversationIds.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

runMessageReportRepositoryContract("Prisma", () => ({ repo: repository, createUser, createDm, postMessage }));
