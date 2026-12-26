// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/events/route";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { prisma } from "@/lib/prisma";
import { PRESENCE_CHANNEL } from "@/lib/realtime/channels";
import { closeListener } from "@/lib/realtime/listener";
import { OFFLINE_DELAY_MS } from "@/lib/realtime/presence";
import { resolveRecipients } from "@/lib/realtime/recipients";
import { orderedPair } from "@/lib/social/contact-pair";
import { onlineContactIds } from "@/lib/social/online-contacts";
import { userSettingsService } from "@/lib/user/user-settings-service";

// Online status of accepted Contacts (#370) with the real stream, LISTEN/NOTIFY and
// database: only the session is faked. How tabs are counted is in tests/unit/realtime/presence.test.ts
vi.mock("@/lib/permissions/require-api-auth", () => ({ requireApiAuth: vi.fn() }));

const PREFIX = "presence-";
let counter = 0;
let closeTabs: (() => Promise<void>)[] = [];

async function createUser(data: { roleGlobal?: "admin"; showOnline?: boolean; blockedAt?: Date } = {}): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, ...data } });
  return user.id;
}

async function makeContacts(u1: string, u2: string, status: "accepted" | "pending" = "accepted"): Promise<void> {
  await prisma.contact.create({ data: { ...orderedPair(u1, u2), status, requestedBy: u1 } });
}

// A browser tab: everything its stream received so far, and how to close it
async function openTab(userId: string) {
  vi.mocked(requireApiAuth).mockResolvedValueOnce({ id: userId, email: "x@example.test", nick: "x", roleGlobal: "user" });
  const response = await GET(new Request("http://localhost/api/events"));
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
  return {
    close,
    // The online status changes of that person, in the order they arrived
    changesOf: (person: string) =>
      received
        .split("\n\n")
        .filter((event) => event.startsWith(`event: ${PRESENCE_CHANNEL}\n`))
        .map((event) => JSON.parse(event.slice(event.indexOf("data: ") + 6)))
        .filter((payload) => payload.userId === person)
        .map((payload) => payload.online),
  };
}

const LONGER_THAN_THE_DELAY = { timeout: OFFLINE_DELAY_MS + 3000 };

let ana: string;
let luis: string;

beforeEach(async () => {
  ana = await createUser();
  luis = await createUser();
  await makeContacts(ana, luis);
});

afterEach(async () => {
  await Promise.all(closeTabs.map((close) => close()));
  closeTabs = [];
  // Forgets who just left: their "offline" would run seconds later, with the test file over
  const { presence } = globalThis as unknown as { presence: Map<string, { offlineTimer?: NodeJS.Timeout }> };
  presence.forEach(({ offlineTimer }) => clearTimeout(offlineTimer));
  presence.clear();
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});

afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

describe("onlineContactIds (#370)", () => {
  it("gives the accepted Contacts with a tab open, from both sides of the pair", async () => {
    const offline = await createUser();
    await makeContacts(offline, luis);
    await Promise.all([openTab(ana), openTab(luis)]);

    expect(await onlineContactIds(luis)).toEqual([ana]);
    expect(await onlineContactIds(ana)).toEqual([luis]);
  });

  it("leaves out pending requests, strangers, blocked accounts and who hides it", async () => {
    const pending = await createUser();
    const stranger = await createUser({ roleGlobal: "admin" });
    const blocked = await createUser({ blockedAt: new Date() });
    const hidden = await createUser({ showOnline: false });
    await makeContacts(pending, luis, "pending");
    await makeContacts(blocked, luis);
    await makeContacts(hidden, luis);
    await Promise.all([pending, stranger, blocked, hidden].map((id) => openTab(id)));

    expect(await onlineContactIds(luis)).toEqual([]);
    expect(await onlineContactIds(pending)).toEqual([]);
    expect(await onlineContactIds(stranger)).toEqual([]);
  });
});

describe("a stream that ends before it is set up (#370)", () => {
  it("does not count as online when the tab has already left", async () => {
    vi.mocked(requireApiAuth).mockResolvedValueOnce({ id: ana, email: "x@example.test", nick: "x", roleGlobal: "user" });
    await GET(new Request("http://localhost/api/events", { signal: AbortSignal.abort() }));

    expect(await onlineContactIds(luis)).toEqual([]);
  });

  it("does not count as online when the first write fails", async () => {
    vi.mocked(requireApiAuth).mockResolvedValueOnce({ id: ana, email: "x@example.test", nick: "x", roleGlobal: "user" });
    const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, "enqueue").mockImplementationOnce(() => {
      throw new TypeError("Invalid state: Controller is already closed");
    });
    try {
      await GET(new Request("http://localhost/api/events"));
      expect(enqueue).toHaveBeenCalledTimes(1);
    } finally {
      enqueue.mockRestore();
    }

    expect(await onlineContactIds(luis)).toEqual([]);
  });
});

describe("recipients of a change of online status (#370)", () => {
  const change = (userId: string, online: boolean) => ({ channel: PRESENCE_CHANNEL, payload: { userId, online } });

  it("reaches the accepted Contacts only", async () => {
    const pending = await createUser();
    const admin = await createUser({ roleGlobal: "admin" });
    const blocked = await createUser({ blockedAt: new Date() });
    await makeContacts(ana, pending, "pending");
    await makeContacts(ana, blocked);

    for (const online of [true, false]) {
      const canReceive = await resolveRecipients(change(ana, online));
      expect(canReceive(luis)).toBe(true);
      for (const id of [ana, pending, admin, blocked]) {
        expect(canReceive(id)).toBe(false);
      }
    }
  });

  it("never says online of who hides it or is blocked, but does say offline", async () => {
    for (const data of [{ showOnline: false }, { blockedAt: new Date() }]) {
      const person = await createUser(data);
      await makeContacts(person, luis);

      expect((await resolveRecipients(change(person, true)))(luis)).toBe(false);
      expect((await resolveRecipients(change(person, false)))(luis)).toBe(true);
    }
  });

  it("stops reaching whoever is no longer a Contact", async () => {
    await prisma.contact.deleteMany({ where: orderedPair(ana, luis) });

    for (const online of [true, false]) {
      expect((await resolveRecipients(change(ana, online)))(luis)).toBe(false);
    }
  });

  it("reaches nobody without a user", async () => {
    const canReceive = await resolveRecipients({ channel: PRESENCE_CHANNEL, payload: { online: true } });
    expect(canReceive(luis)).toBe(false);
  });
});

describe("online status on the stream (#370)", () => {
  it(
    "tells the Contact when the first tab opens and the last one closes",
    async () => {
      const luisTab = await openTab(luis);
      const first = await openTab(ana);
      const second = await openTab(ana);
      await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true]));

      await first.close();
      await second.close();
      await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true, false]), LONGER_THAN_THE_DELAY);
      expect(await onlineContactIds(luis)).toEqual([]);
    },
    OFFLINE_DELAY_MS + 6000,
  );

  it("hiding it says offline at once, and showing it again says online", async () => {
    const luisTab = await openTab(luis);
    await openTab(ana);
    await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true]));

    await userSettingsService.updatePrivacy(ana, { showOnline: false });
    await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true, false]));
    expect(await onlineContactIds(luis)).toEqual([]);

    await userSettingsService.updatePrivacy(ana, { showOnline: true });
    await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true, false, true]));
    expect(await onlineContactIds(luis)).toEqual([ana]);
  });

  it(
    "says nothing of who hides it, neither when they come nor when they leave",
    async () => {
      const hidden = await createUser({ showOnline: false });
      await makeContacts(hidden, luis);
      const luisTab = await openTab(luis);
      const hiddenTab = await openTab(hidden);
      await hiddenTab.close();
      await new Promise((resolve) => setTimeout(resolve, OFFLINE_DELAY_MS + 500));
      // Commit order: a notice of the hidden person would come before this one
      await openTab(ana);
      await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true]));

      expect(luisTab.changesOf(hidden)).toEqual([]);
    },
    OFFLINE_DELAY_MS + 6000,
  );

  it("changing the setting with no tab open, or another setting, tells nobody", async () => {
    const luisTab = await openTab(luis);
    await userSettingsService.updatePrivacy(ana, { showOnline: false });
    await userSettingsService.updatePrivacy(ana, { showOnline: true });
    await openTab(ana);
    await userSettingsService.updatePrivacy(ana, { statsPublic: true });
    await vi.waitFor(() => expect(luisTab.changesOf(ana)).toEqual([true]));
  });
});
