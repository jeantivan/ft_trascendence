// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import {
  findDmOther,
  listAcceptedContacts,
  listDirectMessages,
  listGroupmates,
  listPendingRequests,
  splitDirectMessages,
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

// The conversations a test made: deleting the users leaves them without participants
const conversationIds: string[] = [];

// A DM between two users, as accepting a Contact opens it, with one message by
// the first user if withMessage
async function createDm(u1: string, u2: string, withMessage: boolean): Promise<string> {
  const conversation = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: u1 }, { userId: u2 }] } },
  });
  conversationIds.push(conversation.id);
  if (withMessage) {
    await prisma.message.create({ data: { conversationId: conversation.id, authorId: u1, body: "Hola" } });
  }
  return conversation.id;
}

function ids(people: ContactListItem[]): string[] {
  return people.map((person) => person.id).sort();
}

afterEach(async () => {
  // Messages go with their conversation (cascade)
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds.splice(0) } } });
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

describe("listDirectMessages", () => {
  it("lists my DMs with the other person and whether anyone has written", async () => {
    const [me, friend, exContact] = await createUsers(3);
    const withFriend = await createDm(me, friend, false);
    // A deleted Contact leaves the DM with removedAt: still mine to read
    const withEx = await createDm(exContact, me, true);
    await prisma.conversationParticipant.updateMany({
      where: { conversationId: withEx },
      data: { removedAt: new Date() },
    });

    const dms = await listDirectMessages(me);
    const byId = new Map(dms.map((dm) => [dm.conversationId, dm]));
    expect(dms).toHaveLength(2);
    expect(byId.get(withFriend)?.other?.id).toBe(friend);
    expect(byId.get(withFriend)?.hasMessages).toBe(false);
    expect(byId.get(withEx)?.other?.id).toBe(exContact);
    expect(byId.get(withEx)?.hasMessages).toBe(true);
  });

  it("gives other null when that person deleted their account", async () => {
    const [me, gone] = await createUsers(2);
    const dm = await createDm(gone, me, true);
    await prisma.user.delete({ where: { id: gone } });

    expect(await listDirectMessages(me)).toEqual([{ conversationId: dm, other: null, hasMessages: true }]);
  });

  it("leaves out a DM between two other people", async () => {
    const [me, a, b] = await createUsers(3);
    await createDm(a, b, true);

    expect(await listDirectMessages(me)).toEqual([]);
  });
});

describe("findDmOther", () => {
  it("gives the other participant, and null once they deleted their account", async () => {
    const [me, other] = await createUsers(2);
    const dm = await createDm(me, other, false);

    expect((await findDmOther(dm, me))?.id).toBe(other);
    await prisma.user.delete({ where: { id: other } });
    expect(await findDmOther(dm, me)).toBeNull();
  });
});

// No database: splitDirectMessages only joins two lists already read
describe("splitDirectMessages", () => {
  const ANA = { id: "a", nick: "Ana", image: "/api/files/1" };
  const BEA = { id: "b", nick: "Bea", image: "/api/files/2" };
  const CARLA = { id: "c", nick: "Carla", image: "/api/files/3" };

  it("gives each Contact their DM and lists the others with messages as past, silhouette and deleted last", () => {
    const { contacts, past } = splitDirectMessages(
      [ANA],
      [
        { conversationId: "gone", other: null, hasMessages: true },
        { conversationId: "dm-carla", other: CARLA, hasMessages: true },
        { conversationId: "dm-ana", other: ANA, hasMessages: false },
        { conversationId: "dm-bea", other: BEA, hasMessages: true },
        { conversationId: "empty", other: { id: "d", nick: "Dani", image: null }, hasMessages: false },
      ],
    );

    expect(contacts).toEqual([{ ...ANA, conversationId: "dm-ana" }]);
    expect(past).toEqual([
      { conversationId: "dm-bea", other: { ...BEA, image: null } },
      { conversationId: "dm-carla", other: { ...CARLA, image: null } },
      { conversationId: "gone", other: null },
    ]);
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
