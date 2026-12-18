// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { lockEventForPost, PrismaEventChatRepository } from "@/lib/events/chat-repository";
import { runEventChatRepositoryContract } from "../support/event-chat-repository-contract";
import { withLockHarness } from "../support/lock-harness";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { EVENT_MESSAGE_CREATED_CHANNEL, EVENT_MESSAGE_DELETED_CHANNEL } from "@/lib/realtime/channels";

const PREFIX = "event-chat-repository-";
const repository = new PrismaEventChatRepository(prisma);
let count = 0;

async function createClub(): Promise<string> {
  // The prefix lets afterEach find the club: deleting it removes its Events, their
  // chats, messages and memberships (Cascade)
  const club = await prisma.organization.create({
    data: { name: `${PREFIX}${count++}`, timezone: "Europe/Madrid" },
  });
  return club.id;
}

async function addMember(
  orgId: string,
  role: "manager" | "athlete",
  nick?: string,
  image?: string | null,
): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `${PREFIX}${count++}@example.com`, nick, image, memberships: { create: { orgId, role } } },
  });
  return user.id;
}

async function addEvent(orgId: string): Promise<string> {
  const event = await prisma.event.create({
    data: {
      orgId,
      title: "Rodaje del domingo",
      location: "Parque",
      startsAt: new Date("2030-01-02T10:00:00.000Z"),
      conversation: { create: { kind: "event" } },
    },
    select: { id: true },
  });
  return event.id;
}

async function setChatParticipant(eventId: string, userId: string, removedAt: Date | null): Promise<void> {
  const chat = await prisma.conversation.findUniqueOrThrow({ where: { eventId }, select: { id: true } });
  await prisma.conversationParticipant.upsert({
    where: { conversationId_userId: { conversationId: chat.id, userId } },
    create: { conversationId: chat.id, userId, removedAt },
    update: { removedAt },
  });
}

afterEach(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

runEventChatRepositoryContract("Prisma", () => ({
  repo: repository,
  createClub,
  addMember,
  addEvent,
  setChatParticipant,
  cancelEvent: async (eventId) => {
    await prisma.event.update({ where: { id: eventId }, data: { cancelledAt: new Date("2030-01-01T09:00:00.000Z") } });
  },
  removeMembership: async (orgId, userId) => {
    await prisma.membership.delete({ where: { userId_orgId: { userId, orgId } } });
  },
}));

// The races of #238 the contract cannot see: posting while another transaction
// changes the facts it depends on. Rule 4: the post waits for that change and is
// checked against it
describe("PrismaEventChatRepository.postMessage at the same time (#238)", () => {
  const NOW = new Date("2030-01-01T10:00:00.000Z");

  async function newChat() {
    const orgId = await createClub();
    const athleteId = await addMember(orgId, "athlete");
    const eventId = await addEvent(orgId);
    await setChatParticipant(eventId, athleteId, null);
    return { orgId, athleteId, eventId };
  }

  async function postWhile(
    gateWork: (tx: Prisma.TransactionClient) => Promise<unknown>,
    waitsAt: string,
    chat: { orgId: string; athleteId: string; eventId: string },
  ) {
    return withLockHarness(async (harness) => {
      const gate = await harness.holdLock("gate", gateWork);
      const client = harness.client("post");
      const posting = harness.track(
        new PrismaEventChatRepository(client.db).postMessage(chat.orgId, chat.eventId, chat.athleteId, "Hola", NOW),
      );
      await harness.waitUntilWaiting(gate, [{ name: "post", client, queryFragment: waitsAt }]);
      gate.release();
      return posting;
    });
  }

  // Row 13
  it("rejects the post of an Athlete expelled while they write", { timeout: 30_000 }, async () => {
    const chat = await newChat();
    // G is an expelFromEvent that has not committed: it holds the Event and has
    // already taken the Athlete out of the chat
    const result = await postWhile(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${chat.eventId}::uuid FOR NO KEY UPDATE`;
        await tx.conversationParticipant.updateMany({
          where: { userId: chat.athleteId, conversation: { eventId: chat.eventId } },
          data: { removedAt: NOW },
        });
      },
      "FROM events",
      chat,
    );
    expect(result).toEqual({ ok: false, reason: "read-only" });
    await expect(prisma.message.count({ where: { conversation: { eventId: chat.eventId } } })).resolves.toBe(0);
  });

  // Row 19
  it("rejects a post while the Manager cancels the Event", { timeout: 30_000 }, async () => {
    const chat = await newChat();
    const result = await postWhile(
      (tx) => tx.event.update({ where: { id: chat.eventId }, data: { cancelledAt: NOW } }),
      "FROM events",
      chat,
    );
    expect(result).toEqual({ ok: false, reason: "cancelled" });
  });

  // Row 15: ids are given at insert but posts commit in any order. Had a later id
  // committed first, a tab asking ?after=<that id> would skip the earlier one forever
  it("makes a second post wait for the first one, so ids commit in order", { timeout: 30_000 }, async () => {
    const chat = await newChat();
    const managerId = await addMember(chat.orgId, "manager");
    const first = await withLockHarness(async (harness) => {
      // G is a post that has inserted its message and not committed
      let firstId = BigInt(0);
      const gate = await harness.holdLock("first post", async (tx) => {
        await lockEventForPost(tx, chat.orgId, chat.eventId);
        const conversation = await tx.conversation.findUniqueOrThrow({ where: { eventId: chat.eventId } });
        const message = await tx.message.create({
          data: { conversationId: conversation.id, authorId: managerId, body: "primero" },
        });
        firstId = message.id;
      });
      const client = harness.client("post");
      const posting = harness.track(
        new PrismaEventChatRepository(client.db).postMessage(chat.orgId, chat.eventId, chat.athleteId, "segundo", NOW),
      );
      await harness.waitUntilWaiting(gate, [{ name: "post", client, queryFragment: "FROM events" }]);
      gate.release();
      const second = await posting;
      return { firstId, second };
    });
    if (!first.second.ok) throw new Error(first.second.reason);
    expect(first.second.messageId > first.firstId).toBe(true);
  });

  // A block (#102) commits while the user posts: requireOrgRole let them in before
  it("rejects the post of someone blocked while they write", { timeout: 30_000 }, async () => {
    const chat = await newChat();
    const result = await postWhile(
      (tx) => tx.user.update({ where: { id: chat.athleteId }, data: { blockedAt: NOW } }),
      "FROM users",
      chat,
    );
    expect(result).toEqual({ ok: false, reason: "not-found" });
  });

  // Leaving the club (#150): ClubExitService locks the user row, then deletes the membership
  it("rejects the post of someone leaving the club while they write", { timeout: 30_000 }, async () => {
    const chat = await newChat();
    const result = await postWhile(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${chat.athleteId}::uuid FOR NO KEY UPDATE`;
        await tx.membership.delete({ where: { userId_orgId: { userId: chat.athleteId, orgId: chat.orgId } } });
      },
      "FROM users",
      chat,
    );
    expect(result).toEqual({ ok: false, reason: "not-found" });
  });
});

// The live notices the contract cannot see (the in-memory one has no realtime)
describe("PrismaEventChatRepository notices (#337)", () => {
  const NOW = new Date("2030-01-01T10:00:00.000Z");

  // Collects what the hub hands to the SSE streams for one Event
  async function listenTo(eventId: string) {
    await ensureListener();
    const received: RealtimeEvent[] = [];
    const unsubscribe = subscribe((event) => {
      if (event.payload.eventId === eventId) {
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
      throw new Error(`no ${channel} for ${eventId}`);
    }
    return { received, unsubscribe, waitFor };
  }

  it("announces a posted and a deleted message with ids only, never the text", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const eventId = await addEvent(orgId);
    const listener = await listenTo(eventId);
    try {
      const posted = await repository.postMessage(orgId, eventId, managerId, "Texto privado", NOW);
      if (!posted.ok) throw new Error(posted.reason);
      await repository.deleteMessage(orgId, eventId, managerId, posted.messageId, NOW);

      const ids = { orgId, eventId, messageId: posted.messageId.toString() };
      expect((await listener.waitFor(EVENT_MESSAGE_CREATED_CHANNEL)).payload).toEqual(ids);
      expect((await listener.waitFor(EVENT_MESSAGE_DELETED_CHANNEL)).payload).toEqual(ids);
      expect(JSON.stringify(listener.received)).not.toContain("Texto privado");
    } finally {
      listener.unsubscribe();
    }
  });
  it("announces nothing when the post is refused or the message was already deleted", async () => {
    const orgId = await createClub();
    const managerId = await addMember(orgId, "manager");
    const outsider = await addMember(orgId, "athlete");
    const eventId = await addEvent(orgId);
    const listener = await listenTo(eventId);
    try {
      const posted = await repository.postMessage(orgId, eventId, managerId, "Hola", NOW);
      if (!posted.ok) throw new Error(posted.reason);
      await repository.deleteMessage(orgId, eventId, managerId, posted.messageId, NOW);
      // The notices of this setup arrive first; only what comes after counts
      await listener.waitFor(EVENT_MESSAGE_DELETED_CHANNEL);
      listener.received.length = 0;

      expect((await repository.postMessage(orgId, eventId, outsider, "Hola", NOW)).ok).toBe(false);
      expect(await repository.deleteMessage(orgId, eventId, managerId, posted.messageId, NOW)).toEqual({
        ok: true,
        changed: false,
      });
      // Commit order: anything published above would arrive before this one
      const last = await repository.postMessage(orgId, eventId, managerId, "Último", NOW);
      if (!last.ok) throw new Error(last.reason);
      await listener.waitFor(EVENT_MESSAGE_CREATED_CHANNEL);
      expect(listener.received.map((event) => [event.channel, event.payload.messageId])).toEqual([
        [EVENT_MESSAGE_CREATED_CHANNEL, last.messageId.toString()],
      ]);
    } finally {
      listener.unsubscribe();
    }
  });
});
