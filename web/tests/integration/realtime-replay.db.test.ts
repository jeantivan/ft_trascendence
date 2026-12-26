// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/events/route";
import { notify } from "@/lib/notifications/notify";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { prisma } from "@/lib/prisma";
import { subscribe } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";
import { MAX_REPLAYED_EVENTS } from "@/lib/realtime/replay";
import { orderedPair } from "@/lib/social/contact-pair";
import { dmRepository } from "@/lib/social/prisma-dm-repository";

// Reconnecting with Last-Event-ID (#370, ADR 0001) on the real stream and database: only
// the session is faked. The online status has its own test, presence.db.test.ts
vi.mock("@/lib/permissions/require-api-auth", () => ({ requireApiAuth: vi.fn() }));
vi.mock("@/lib/realtime/online-status", () => ({ announceConnectionChange: vi.fn() }));

const PREFIX = "replay-";
let counter = 0;
let closeTabs: (() => Promise<void>)[] = [];
const conversationIds: string[] = [];

async function createUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
  return user.id;
}

async function makeDm(u1: string, u2: string): Promise<string> {
  await prisma.contact.create({ data: { ...orderedPair(u1, u2), status: "accepted", requestedBy: u1 } });
  const dm = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: u1 }, { userId: u2 }] } },
  });
  conversationIds.push(dm.id);
  return dm.id;
}

const tell = (userId: string) => prisma.$transaction((tx) => notify(tx, { userId, type: "test", payload: {} })).then(String);

async function writeIn(conversationId: string, authorId: string): Promise<string> {
  const result = await dmRepository.postMessage(conversationId, authorId, "Hola", new Date());
  if (!result.ok) throw new Error(result.reason);
  return result.messageId.toString();
}

// Written and already announced to the tabs open then: one opened now gets no live event of it
async function writeOldIn(conversationId: string, authorId: string) {
  await ensureListener();
  const announced: unknown[] = [];
  const unsubscribe = subscribe((event) => announced.push(event.payload.messageId));
  try {
    const messageId = await writeIn(conversationId, authorId);
    await vi.waitFor(() => expect(announced).toContain(messageId));
  } finally {
    unsubscribe();
  }
}

// A browser tab. lastEventId() is what the browser would send when it reconnects
async function openTab(userId: string, lastEventId?: string) {
  vi.mocked(requireApiAuth).mockResolvedValueOnce({ id: userId, email: "x@example.test", nick: "x", roleGlobal: "user" });
  const headers = lastEventId === undefined ? undefined : { "Last-Event-ID": lastEventId };
  const response = await GET(new Request("http://localhost/api/events", { headers }));
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = "";
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      received += decoder.decode(value);
    }
  })();
  const close = async () => {
    await reader.cancel();
  };
  closeTabs.push(close);
  const events = () =>
    [...received.matchAll(/^event: (.*)\ndata: (.*)$/gm)].map(([, channel, data]) => {
      const payload = JSON.parse(data);
      return `${channel} ${payload.messageId ?? payload.notificationId ?? ""}`.trim();
    });
  // The cursor comes once the replay is over: from then on, everything is live
  const ready = () => vi.waitFor(() => expect(received).toMatch(/(^|\n)id: \d+-\d+\n\n/));
  return { close, events, ready, lastEventId: () => [...received.matchAll(/^id: (.*)$/gm)].at(-1)?.[1] };
}

let ana: string;
let luis: string;
let dm: string;

beforeEach(async () => {
  ana = await createUser();
  luis = await createUser();
  dm = await makeDm(ana, luis);
  // A DM also brings a notification: without it, each test counts only what it made
  await prisma.user.update({ where: { id: luis }, data: { notificationsEnabled: false } });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(closeTabs.map((close) => close()));
  closeTabs = [];
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  conversationIds.length = 0;
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});

afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

const enableNotifications = (id: string) => prisma.user.update({ where: { id }, data: { notificationsEnabled: true } });

describe("reconnecting with Last-Event-ID (#370)", () => {
  it("brings the notifications and DM messages missed meanwhile, once each", async () => {
    const before = await openTab(luis);
    await before.ready();
    await before.close();

    const messages = [await writeIn(dm, ana), await writeIn(dm, ana)];
    await enableNotifications(luis);
    const notifications = [await tell(luis), await tell(luis)];
    const after = await openTab(luis, before.lastEventId());
    await after.ready();

    const missed = [...notifications.map((id) => `notification ${id}`), ...messages.map((id) => `dm_message_created ${id}`)];
    expect(after.events().sort()).toEqual(missed.sort());

    // Nothing new since: a third connection brings nothing
    const again = await openTab(luis, after.lastEventId());
    await again.ready();
    expect(again.events()).toEqual([]);
  });

  it("a tab that opens for the first time gets nothing old", async () => {
    await writeOldIn(dm, ana);
    const tab = await openTab(luis);
    await tab.ready();

    expect(tab.events()).toEqual([]);
  });

  it("live events move the cursor, so they do not come again", async () => {
    const tab = await openTab(luis);
    await tab.ready();
    const messageId = await writeIn(dm, ana);
    await vi.waitFor(() => expect(tab.events()).toEqual([`dm_message_created ${messageId}`]));

    const after = await openTab(luis, tab.lastEventId());
    await after.ready();
    expect(after.events()).toEqual([]);
  });

  it("brings nothing of anyone else, nor of a DM whose Contact is gone", async () => {
    const other = await createUser();
    const othersDm = await makeDm(ana, other);
    const before = await openTab(luis);
    await before.ready();
    await before.close();

    await writeIn(othersDm, ana);
    await tell(other);
    await writeIn(dm, ana);
    await prisma.conversationParticipant.updateMany({ where: { conversationId: dm }, data: { removedAt: new Date() } });
    const after = await openTab(luis, before.lastEventId());
    await after.ready();

    expect(after.events()).toEqual([]);
  });

  it("does not bring a message withdrawn meanwhile", async () => {
    const before = await openTab(luis);
    await before.ready();
    await before.close();

    const withdrawn = await writeIn(dm, ana);
    const kept = await writeIn(dm, ana);
    await prisma.message.update({ where: { id: BigInt(withdrawn) }, data: { deletedAt: new Date() } });
    const after = await openTab(luis, before.lastEventId());
    await after.ready();

    expect(after.events()).toEqual([`dm_message_created ${kept}`]);
  });

  it("what is written while it reconnects comes once", async () => {
    const before = await openTab(luis);
    await before.ready();
    await before.close();

    const ids: string[] = [];
    const [after] = await Promise.all([
      openTab(luis, before.lastEventId()),
      ...Array.from({ length: 8 }, async () => {
        ids.push(await writeIn(dm, ana));
      }),
    ]);

    const expected = ids.map((id) => `dm_message_created ${id}`).sort();
    await vi.waitFor(() => expect(after.events().sort()).toEqual(expected));
    // One more, that comes after all of them: none was still on its way twice
    const last = `dm_message_created ${await writeIn(dm, ana)}`;
    await vi.waitFor(() => expect(after.events()).toContain(last));
    expect(after.events().sort()).toEqual([...expected, last].sort());
  });

  it.each(["not-a-cursor", "", "999999999999999999-999999999999999999"])(
    "with the cursor '%s' it works as a new tab, and the next one is right",
    async (cursor) => {
      await writeOldIn(dm, ana);
      const tab = await openTab(luis, cursor);
      await tab.ready();
      expect(tab.events()).toEqual([]);

      const messageId = await writeIn(dm, ana);
      await vi.waitFor(() => expect(tab.events()).toEqual([`dm_message_created ${messageId}`]));
      expect(tab.lastEventId()).toMatch(new RegExp(`^${messageId}-`));
    },
  );

  it("after missing too many, says resync once instead of sending them", async () => {
    const before = await openTab(luis);
    await before.ready();
    await before.close();
    await prisma.notification.createMany({
      data: Array.from({ length: MAX_REPLAYED_EVENTS + 1 }, () => ({ userId: luis, type: "test", payload: {} })),
    });

    const after = await openTab(luis, before.lastEventId());
    await after.ready();
    expect(after.events()).toEqual(["resync"]);
  });

  it("if the lookup fails, says resync and the stream goes on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma.message, "aggregate").mockRejectedValueOnce(new Error("no database"));
    const tab = await openTab(luis, "1-1");
    await vi.waitFor(() => expect(tab.events()).toEqual(["resync"]));

    const messageId = await writeIn(dm, ana);
    await vi.waitFor(() => expect(tab.events()).toEqual(["resync", `dm_message_created ${messageId}`]));
  });
});
