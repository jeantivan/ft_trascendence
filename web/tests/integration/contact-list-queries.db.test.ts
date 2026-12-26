// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import {
  listAcceptedContacts,
  listGroupmates,
  listPendingRequests,
  type ContactListItem,
} from "@/lib/social/contact-list-queries";

const PREFIX = "contact-list-";
let counter = 0;

// Users sorted by id: in a pair with me, a lower id is userA and a higher id is userB
async function createUsers(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
    ids.push(user.id);
  }
  return ids.sort();
}

// A club with one Group holding these users
async function createGroup(userIds: string[]) {
  await prisma.organization.create({
    data: {
      name: `${PREFIX}${counter++}`,
      timezone: "Europe/Madrid",
      groups: { create: { name: "Group", members: { create: userIds.map((userId) => ({ userId })) } } },
    },
  });
}

async function createContact(requestedBy: string, other: string, status: "pending" | "accepted") {
  await prisma.contact.create({ data: { ...orderedPair(requestedBy, other), requestedBy, status } });
}

function ids(people: ContactListItem[]): string[] {
  return people.map((person) => person.id).sort();
}

afterEach(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("listAcceptedContacts", () => {
  it("lists the other side whether I am userA or userB, and no pending request", async () => {
    const [low, me, high, pending] = await createUsers(4);
    await createContact(low, me, "accepted");
    await createContact(me, high, "accepted");
    await createContact(pending, me, "pending");

    expect(ids(await listAcceptedContacts(me))).toEqual([low, high].sort());
  });
});

describe("listPendingRequests", () => {
  it("splits requests by who asked, with me on either side", async () => {
    const [low, me, high] = await createUsers(3);
    await createContact(low, me, "pending");
    await createContact(me, high, "pending");

    const { incoming, outgoing } = await listPendingRequests(me);
    expect(ids(incoming)).toEqual([low]);
    expect(ids(outgoing)).toEqual([high]);
  });
});

describe("listGroupmates", () => {
  it("lists members of a shared Group once, without me or anyone who already has a row with me", async () => {
    const [me, mate, twoGroups, accepted, pending, stranger] = await createUsers(6);
    await createGroup([me, mate, twoGroups, accepted, pending]);
    await createGroup([me, twoGroups]);
    await createGroup([stranger]);
    await createContact(accepted, me, "accepted");
    await createContact(me, pending, "pending");

    expect(ids(await listGroupmates(me))).toEqual([mate, twoGroups].sort());
  });
});

describe("an id in upper case", () => {
  it("gives the same lists as the stored lower-case id", async () => {
    const [low, me, high] = await createUsers(3);
    await createGroup([me, high]);
    await createContact(low, me, "accepted");
    const upper = me.toUpperCase();

    expect(ids(await listAcceptedContacts(upper))).toEqual([low]);
    expect(ids(await listGroupmates(upper))).toEqual([high]);
  });
});
