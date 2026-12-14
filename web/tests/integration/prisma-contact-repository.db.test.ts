// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import { PrismaContactRepository } from "@/lib/social/prisma-contact-repository";
import { type ContactFixture, runContactRepositoryContract } from "../support/contact-repository-contract";

// Every row this file creates carries the prefix, so cleanup does not touch other test files
const PREFIX = "contact-repo-";
let counter = 0;

// Deleting the users and clubs cascades to memberships, group_members and contacts
afterEach(async () => {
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
});

runContactRepositoryContract("prisma", createFixture);

// Only on Postgres: in memory nothing runs at the same time
describe("PrismaContactRepository: concurrency", () => {
  it("two accepts at once: one wins and afterWrite runs once (#238 rule 3)", async () => {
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
  });
});
