// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import { PrismaContactRepository } from "@/lib/social/prisma-contact-repository";
import { type ContactFixture, runContactRepositoryContract } from "../support/contact-repository-contract";

// Every row this file creates carries the prefix, so cleanup does not touch other test files
const PREFIX = "contact-repo-";
let counter = 0;

// Deleting the users and clubs cascades to memberships, group_members and contacts.
// Conversations carry no name to filter by: the DMs go first, found by their
// participants, because deleting the users would leave them with nobody (and no way to find them)
afterEach(async () => {
  await prisma.conversation.deleteMany({
    where: { kind: "dm", participants: { some: { user: { email: { startsWith: PREFIX } } } } },
  });
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

// On Postgres the foreign keys need real users, clubs and Groups
const createFixture = (): ContactFixture => ({
  repo: new PrismaContactRepository(prisma),
  addUser: async () => {
    const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
    return user.id;
  },
  createClub: async () => {
    const org = await prisma.organization.create({
      data: { name: `${PREFIX}${counter++}`, timezone: "Europe/Madrid" },
    });
    return org.id;
  },
  joinClub: async (orgId, userId) => {
    await prisma.membership.create({ data: { orgId, userId, role: "athlete" } });
  },
  createGroup: async (orgId) => {
    const group = await prisma.group.create({ data: { orgId, name: "Group" } });
    return group.id;
  },
  joinGroup: async (groupId, userId) => {
    await prisma.groupMember.create({ data: { groupId, userId } });
  },
  findContact: async (u1, u2) => {
    return prisma.contact.findUnique({
      where: { userA_userB: orderedPair(u1, u2) },
      select: { userA: true, userB: true, status: true, requestedBy: true },
    });
  },
  addAcceptedContact: async (requesterId, targetId) => {
    await prisma.contact.create({
      data: { ...orderedPair(requesterId, targetId), requestedBy: requesterId, status: "accepted" },
    });
  },
  createDm: async (u1, u2) => {
    const conversation = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: u1 }, { userId: u2 }] } },
    });
    return conversation.id;
  },
  dmRemovedAt: async (conversationId) => {
    const participants = await prisma.conversationParticipant.findMany({
      where: { conversationId },
      select: { removedAt: true },
    });
    return participants.map((participant) => participant.removedAt);
  },
  findDms: async (u1, u2) => {
    const conversations = await prisma.conversation.findMany({
      where: {
        kind: "dm",
        AND: [{ participants: { some: { userId: u1 } } }, { participants: { some: { userId: u2 } } }],
      },
      select: { id: true },
    });
    return conversations.map((conversation) => conversation.id);
  },
});

runContactRepositoryContract("prisma", createFixture);

// Only on Postgres: in memory nothing runs at the same time
describe("PrismaContactRepository: concurrency", () => {
  it("two accepts at once: one wins, afterWrite runs once and one DM is made (#238 rule 3, row 20)", async () => {
    const fixture = createFixture();
    const requester = await fixture.addUser();
    const target = await fixture.addUser();
    await fixture.repo.createPending(requester, target);
    let calls = 0;
    const countCall = async () => {
      calls++;
    };

    const results = await Promise.all([
      fixture.repo.acceptPending(requester, target, countCall),
      fixture.repo.acceptPending(requester, target, countCall),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(calls).toBe(1);
    await expect(fixture.findDms(requester, target)).resolves.toHaveLength(1);
  });
});

// Only on Postgres: the in-memory repository has no messages
describe("PrismaContactRepository: deleteAccepted keeps the DM history", () => {
  it("the messages of their DM stay, not deleted", async () => {
    const fixture = createFixture();
    const u1 = await fixture.addUser();
    const u2 = await fixture.addUser();
    await fixture.addAcceptedContact(u1, u2);
    const dmId = await fixture.createDm(u1, u2);
    await prisma.message.create({ data: { conversationId: dmId, authorId: u1, body: "hola" } });

    await fixture.repo.deleteAccepted(u1, u2);

    const messages = await prisma.message.findMany({ where: { conversationId: dmId } });
    expect(messages).toHaveLength(1);
    expect(messages[0].deletedAt).toBeNull();
  });
});
