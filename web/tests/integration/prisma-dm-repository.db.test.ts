// @vitest-environment node
import { afterAll, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import { PrismaDmRepository } from "@/lib/social/prisma-dm-repository";
import { runDmRepositoryContract } from "../support/dm-repository-contract";

// Every user this file creates carries the prefix, so cleanup does not touch other test files
const PREFIX = "dm-repo-";
let counter = 0;

// Conversations carry no name to filter by: they go first, found by their
// participants (deleting the users would leave them with nobody). Their messages go
// with them (cascade); deleting the users cascades to contacts
afterEach(async () => {
  await prisma.conversation.deleteMany({
    where: { participants: { some: { user: { email: { startsWith: PREFIX } } } } },
  });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

runDmRepositoryContract("prisma", () => ({
  repo: new PrismaDmRepository(prisma),
  addUser: async (nick, image) => {
    const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, nick, image } });
    return user.id;
  },
  createDm: async (u1, u2) => {
    const conversation = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: u1 }, { userId: u2 }] } },
    });
    return conversation.id;
  },
  setRemovedAt: async (conversationId, userId, removedAt) => {
    await prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { removedAt },
    });
  },
  addAcceptedContact: async (u1, u2) => {
    await prisma.contact.create({ data: { ...orderedPair(u1, u2), requestedBy: u1, status: "accepted" } });
  },
  addMessage: async (conversationId, authorId, body) => {
    const message = await prisma.message.create({ data: { conversationId, authorId, body } });
    return message.id;
  },
  deleteMessage: async (messageId) => {
    await prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date() } });
  },
  // Kind "event" with no Event row: enough to check the DM route ignores it, without
  // creating a club and an Event (eventId is optional in the schema)
  createEventChat: async (userId) => {
    const conversation = await prisma.conversation.create({
      data: { kind: "event", participants: { create: [{ userId }] } },
    });
    return conversation.id;
  },
}));
