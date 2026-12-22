// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { DM_MESSAGE_RECEIVED } from "@/lib/notifications/catalog";
import { prisma } from "@/lib/prisma";
import { DM_MESSAGE_CREATED_CHANNEL } from "@/lib/realtime/channels";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { orderedPair } from "@/lib/social/contact-pair";
import { lockContactForPost, PrismaDmRepository } from "@/lib/social/prisma-dm-repository";
import { runDmRepositoryContract } from "../support/dm-repository-contract";
import { withLockHarness } from "../support/lock-harness";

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
  await closeListener();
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
  deleteUser: async (userId) => {
    await prisma.user.delete({ where: { id: userId } });
  },
}));

// What the contract cannot see (the in-memory one has no realtime or notifications)
describe("PrismaDmRepository notices (#155)", () => {
  const NOW = new Date("2030-01-02T10:00:00.000Z");
  const repo = new PrismaDmRepository(prisma);

  // Two Contacts with their DM, as accepting the Contact leaves them
  async function newDm(beaNotifications = true) {
    const ana = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
    const bea = await prisma.user.create({
      data: { email: `${PREFIX}${counter++}@example.com`, notificationsEnabled: beaNotifications },
    });
    await prisma.contact.create({ data: { ...orderedPair(ana.id, bea.id), requestedBy: ana.id, status: "accepted" } });
    const dm = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: ana.id }, { userId: bea.id }] } },
    });
    return { ana: ana.id, bea: bea.id, dmId: dm.id };
  }

  // Collects what the hub hands to the SSE streams for one DM
  async function listenTo(conversationId: string) {
    await ensureListener();
    const received: RealtimeEvent[] = [];
    const unsubscribe = subscribe((event) => {
      if (event.payload.conversationId === conversationId) {
        received.push(event);
      }
    });
    async function waitFor(channel: string) {
      for (let i = 0; i < 100; i++) {
        const found = received.find((event) => event.channel === channel);
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`no ${channel} for ${conversationId}`);
    }
    return { received, unsubscribe, waitFor };
  }

  function notificationsOf(userId: string) {
    return prisma.notification.findMany({ where: { userId }, select: { type: true, payload: true } });
  }

  it("announces the message and notifies the other with ids only, never the text", async () => {
    const { ana, bea, dmId } = await newDm();
    const listener = await listenTo(dmId);
    try {
      const posted = await repo.postMessage(dmId, ana, "Texto privado", NOW);
      if (!posted.ok) throw new Error(posted.reason);

      const ids = { conversationId: dmId, messageId: posted.messageId.toString() };
      expect((await listener.waitFor(DM_MESSAGE_CREATED_CHANNEL)).payload).toEqual(ids);
      expect(await notificationsOf(bea)).toEqual([{ type: DM_MESSAGE_RECEIVED, payload: ids }]);
      expect(await notificationsOf(ana)).toEqual([]);
      expect(JSON.stringify(listener.received)).not.toContain("Texto privado");
    } finally {
      listener.unsubscribe();
    }
  });

  it("does not notify the other when they turned notifications off, but still announces", async () => {
    const { ana, bea, dmId } = await newDm(false);
    const listener = await listenTo(dmId);
    try {
      const posted = await repo.postMessage(dmId, ana, "hola", NOW);
      if (!posted.ok) throw new Error(posted.reason);

      await listener.waitFor(DM_MESSAGE_CREATED_CHANNEL);
      expect(await notificationsOf(bea)).toEqual([]);
    } finally {
      listener.unsubscribe();
    }
  });

  it("notifies nobody when the post is refused", async () => {
    const { ana, bea, dmId } = await newDm();
    await prisma.contact.delete({ where: { userA_userB: orderedPair(ana, bea) } });

    expect(await repo.postMessage(dmId, ana, "hola", NOW)).toEqual({ ok: false, reason: "read-only" });
    expect(await notificationsOf(bea)).toEqual([]);
  });
});

// The races of #238 the contract cannot see: posting while another transaction
// changes what the post depends on. Rule 4: the post waits for it and is checked against it
describe("PrismaDmRepository.postMessage at the same time (#238)", () => {
  const NOW = new Date("2030-01-02T10:00:00.000Z");

  // Two Contacts with their DM, as accepting the Contact leaves them
  async function newDm() {
    const ana = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
    const bea = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
    const pair = orderedPair(ana.id, bea.id);
    await prisma.contact.create({ data: { ...pair, requestedBy: ana.id, status: "accepted" } });
    const dm = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: ana.id }, { userId: bea.id }] } },
    });
    return { ana, bea, pair, dm };
  }

  // Row 21: A deletes the Contact in one browser while B posts in another
  it("rejects a post while the other deletes the Contact", { timeout: 30_000 }, async () => {
    const { bea, pair, dm } = await newDm();

    const result = await withLockHarness(async (harness) => {
      // G is a deleteAccepted by Ana that has not committed: the Contact is gone
      // and both rows have removedAt
      const gate = await harness.holdLock("gate", async (tx) => {
        await tx.contact.delete({ where: { userA_userB: pair } });
        await tx.conversationParticipant.updateMany({ where: { conversationId: dm.id }, data: { removedAt: NOW } });
      });
      const client = harness.client("post");
      const posting = harness.track(new PrismaDmRepository(client.db).postMessage(dm.id, bea.id, "Hola", NOW));
      await harness.waitUntilWaiting(gate, [{ name: "post", client, queryFragment: "FROM contacts" }]);
      gate.release();
      return posting;
    });

    expect(result).toEqual({ ok: false, reason: "read-only" });
    await expect(prisma.message.count({ where: { conversationId: dm.id } })).resolves.toBe(0);
  });

  // A block (#102) commits while the author posts: requireAuth let them in before
  it("rejects the post of someone blocked while they write", { timeout: 30_000 }, async () => {
    const { ana, dm } = await newDm();

    const result = await withLockHarness(async (harness) => {
      // G is the Admin's block: it locks the account FOR UPDATE, as lockAccountAndAdmins
      // does, and sets blockedAt, not committed
      const gate = await harness.holdLock("block", async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${ana.id}::uuid FOR UPDATE`;
        await tx.user.update({ where: { id: ana.id }, data: { blockedAt: NOW } });
      });
      const client = harness.client("post");
      const posting = harness.track(new PrismaDmRepository(client.db).postMessage(dm.id, ana.id, "Hola", NOW));
      await harness.waitUntilWaiting(gate, [{ name: "post", client, queryFragment: "FROM users" }]);
      gate.release();
      return posting;
    });

    expect(result).toEqual({ ok: false, reason: "not-found" });
    await expect(prisma.message.count({ where: { conversationId: dm.id } })).resolves.toBe(0);
  });

  // Row 15: ids are given at insert but posts commit in any order. Had a later id
  // committed first, a tab asking ?after=<that id> would skip the earlier one forever
  it("makes a second post wait for the first one, so ids commit in order", { timeout: 30_000 }, async () => {
    const { ana, bea, dm } = await newDm();

    const { firstId, second } = await withLockHarness(async (harness) => {
      // G is Ana's post: it holds the Contact and has inserted its message, not committed
      let firstId = BigInt(0);
      const gate = await harness.holdLock("first post", async (tx) => {
        await lockContactForPost(tx, ana.id, bea.id);
        const message = await tx.message.create({ data: { conversationId: dm.id, authorId: ana.id, body: "primero" } });
        firstId = message.id;
      });
      const client = harness.client("post");
      const posting = harness.track(new PrismaDmRepository(client.db).postMessage(dm.id, bea.id, "segundo", NOW));
      await harness.waitUntilWaiting(gate, [{ name: "post", client, queryFragment: "FROM contacts" }]);
      gate.release();
      return { firstId, second: await posting };
    });

    if (!second.ok) throw new Error(second.reason);
    expect(second.messageId > firstId).toBe(true);
  });
});
