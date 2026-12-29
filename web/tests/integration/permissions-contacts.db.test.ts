// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as openStream } from "@/app/api/events/route";
import { expelMemberAction } from "@/lib/org/actions";
import { prisma } from "@/lib/prisma";
import { PRESENCE_CHANNEL } from "@/lib/realtime/channels";
import { closeListener } from "@/lib/realtime/listener";
import { isOnline } from "@/lib/realtime/presence";
import { publish } from "@/lib/realtime/publish";
import { acceptContactAction, deleteContactAction, requestContactAction } from "@/lib/social/actions";
import type { ContactListItem } from "@/lib/social/contact-list-queries";
import { postDmMessageAction } from "@/lib/social/dm-actions";
import { onlineContactIds } from "@/lib/social/online-contacts";
import { getContactsPage, getDmPage } from "@/lib/social/queries";
import { reportMessageAction } from "@/lib/social/report-actions";
import { updatePrivacyAction } from "@/lib/user/actions";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the online status, the lists of /contacts and the DM page
// /contacts/[id] (#409, matrix #2).
// The real stream, actions, guards and database: only the session is faked. How tabs are
// counted and the 5 s delay are in the presence tests of #370; requesting, answering and
// deleting a Contact, and the DM route and action, in permissions-social.db.test.ts
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new Error(`redirect ${url}`);
  },
  notFound: (): never => {
    throw new Error("404");
  },
  forbidden: (): never => {
    throw new Error("403");
  },
}));

// The real function, but the test can wait for it: the stream does not (everythingDelivered)
const announcements = vi.hoisted((): Promise<void>[] => []);
vi.mock("@/lib/realtime/online-status", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/realtime/online-status")>();
  const announceConnectionChange = (userId: string) => {
    const announcement = actual.announceConnectionChange(userId);
    announcements.push(announcement);
    return announcement;
  };
  return { ...actual, announceConnectionChange };
});

const PREFIX = "permissions-contacts-";

// Longest wait for an event to arrive: the 1 s default is short on a slow machine
const ARRIVAL = { timeout: 5000 };

type Persona = Exclude<keyof PermissionWorld, "clubA" | "clubB">;

// Everyone who is not one of the two Contacts and can sign in
const OUTSIDERS: Persona[] = ["managerA", "managerB", "athleteB", "loner", "admin"];

let world: PermissionWorld;
let tabs: Tab[] = [];

beforeEach(async () => {
  world = await createWorld(PREFIX);
});

afterEach(async () => {
  await Promise.all(tabs.map((tab) => tab.close()));
  tabs = [];
  announcements.length = 0;
  // Forgets who just left: their "offline" would run seconds later, with the test over
  const { presence } = globalThis as unknown as { presence: Map<string, { offlineTimer?: NodeJS.Timeout }> };
  presence.forEach(({ offlineTimer }) => clearTimeout(offlineTimer));
  presence.clear();
  const worldIds = Object.values(world).map((row) => row.id);
  // A DM outlives its participants, and AuditLog has no foreign key
  await prisma.conversation.deleteMany({
    where: { kind: "dm", participants: { some: { userId: { in: worldIds } } } },
  });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: worldIds } } });
  await destroyWorld(PREFIX);
});

afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

async function succeed(call: Promise<{ success: boolean }>): Promise<void> {
  expect(await call).toMatchObject({ success: true });
}

// athleteA and otherAthleteA share a Group of club A; nobody else does
async function shareGroup(): Promise<void> {
  await prisma.group.create({
    data: {
      orgId: world.clubA.id,
      name: "Maratón",
      members: { create: [{ userId: world.athleteA.id }, { userId: world.otherAthleteA.id }] },
    },
  });
}

// athleteA asks, otherAthleteA has not answered
async function requestContact(): Promise<void> {
  await shareGroup();
  signInAs(world.athleteA);
  await succeed(requestContactAction({ targetId: world.otherAthleteA.id }));
}

async function becomeContacts(): Promise<void> {
  await requestContact();
  signInAs(world.otherAthleteA);
  await succeed(acceptContactAction({ userId: world.athleteA.id }));
}

interface Tab {
  close: () => Promise<void>;
  // The online status changes received so far, of anybody
  changes: () => { userId: string; online: boolean }[];
  resyncs: () => number;
}

// A browser tab of that person, through the real guard of /api/events
async function openTab(who: Persona): Promise<Tab> {
  signInAs(world[who]);
  const response = await openStream(new Request("http://localhost/api/events"));
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = "";
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      received += decoder.decode(value, { stream: true });
    }
  })();
  const dataOf = (channel: string) =>
    [...received.matchAll(/^event: (.*)\ndata: (.*)\n\n/gm)].filter((event) => event[1] === channel).map((event) => event[2]);
  const tab = {
    close: () => reader.cancel(),
    changes: () => dataOf(PRESENCE_CHANNEL).map((data) => JSON.parse(data)),
    resyncs: () => dataOf("resync").length,
  };
  tabs.push(tab);
  return tab;
}

// Every change until now has reached whoever it had to: they are published, events keep
// their order, and "resync" goes to every tab
async function everythingDelivered(): Promise<void> {
  await Promise.all(announcements);
  const before = tabs.map((tab) => tab.resyncs());
  await prisma.$transaction((tx) => publish(tx, "resync", {}));
  await vi.waitFor(() => tabs.forEach((tab, i) => expect(tab.resyncs()).toBeGreaterThan(before[i])), ARRIVAL);
}

const online = (userId: string) => ({ userId, online: true });
const offline = (userId: string) => ({ userId, online: false });

describe("Permissions: the online status is for accepted Contacts only (#409)", () => {
  it("the Contact is told; a Manager, another club, someone in no club and the Admin are not", async () => {
    await becomeContacts();
    const contactTab = await openTab("otherAthleteA");
    // One at a time: the session is one for the whole test
    const outsiderTabs: Tab[] = [];
    for (const who of OUTSIDERS) {
      outsiderTabs.push(await openTab(who));
    }

    await openTab("athleteA");
    await vi.waitFor(() => expect(contactTab.changes()).toContainEqual(online(world.athleteA.id)), ARRIVAL);
    signInAs(world.athleteA);
    await succeed(updatePrivacyAction({ showOnline: false }));
    await vi.waitFor(() => expect(contactTab.changes()).toContainEqual(offline(world.athleteA.id)), ARRIVAL);
    await everythingDelivered();

    expect(outsiderTabs.map((tab) => tab.changes())).toEqual(OUTSIDERS.map(() => []));
    for (const who of OUTSIDERS) {
      expect(await onlineContactIds(world[who].id)).toEqual([]);
    }
  });

  it("a pending request shows it to neither of the two, until it is accepted", async () => {
    await requestContact();
    const asked = await openTab("otherAthleteA");
    const asker = await openTab("athleteA");
    // Opened before the asker's tab, which may have missed it: change again with both open
    signInAs(world.otherAthleteA);
    await succeed(updatePrivacyAction({ showOnline: false }));
    await succeed(updatePrivacyAction({ showOnline: true }));
    await everythingDelivered();

    expect([asked.changes(), asker.changes()]).toEqual([[], []]);
    expect(await onlineContactIds(world.athleteA.id)).toEqual([]);
    expect(await onlineContactIds(world.otherAthleteA.id)).toEqual([]);

    signInAs(world.otherAthleteA);
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    expect(await onlineContactIds(world.athleteA.id)).toEqual([world.otherAthleteA.id]);
    expect(await onlineContactIds(world.otherAthleteA.id)).toEqual([world.athleteA.id]);
  });

  it.each<Persona>(["athleteA", "otherAthleteA"])("once %s deletes the Contact, neither sees the other", async (who) => {
    await becomeContacts();
    const contactTab = await openTab("otherAthleteA");
    signInAs(world[who]);
    const other = who === "athleteA" ? world.otherAthleteA : world.athleteA;
    await succeed(deleteContactAction({ userId: other.id }));

    await openTab("athleteA");
    await everythingDelivered();

    expect(contactTab.changes()).toEqual([]);
    expect(await onlineContactIds(world.athleteA.id)).toEqual([]);
    expect(await onlineContactIds(world.otherAthleteA.id)).toEqual([]);
  });

  it("who hides it is not shown when they open a tab, and still sees the others", async () => {
    await becomeContacts();
    signInAs(world.athleteA);
    await succeed(updatePrivacyAction({ showOnline: false }));
    const contactTab = await openTab("otherAthleteA");
    await openTab("athleteA");
    await everythingDelivered();

    expect(contactTab.changes()).toEqual([]);
    expect(await onlineContactIds(world.otherAthleteA.id)).toEqual([]);
    expect(await onlineContactIds(world.athleteA.id)).toEqual([world.otherAthleteA.id]);
  });

  it("a Contact expelled from the club still sees it: Contacts are personal", async () => {
    await becomeContacts();
    signInAs(world.managerA);
    const fields = new FormData();
    fields.set("userId", world.otherAthleteA.id);
    await succeed(expelMemberAction(world.clubA.id, null, fields));
    const contactTab = await openTab("otherAthleteA");

    await openTab("athleteA");
    await vi.waitFor(() => expect(contactTab.changes()).toEqual([online(world.athleteA.id)]), ARRIVAL);
    // And the other way round
    expect(await onlineContactIds(world.athleteA.id)).toEqual([world.otherAthleteA.id]);
    await everythingDelivered();
  });

  it("signed-out callers and a blocked account get 401, and do not count as online", async () => {
    await becomeContacts();
    const contactTab = await openTab("otherAthleteA");
    const tryToOpen = async (user: { id: string } | null) => {
      signInAs(user);
      return (await openStream(new Request("http://localhost/api/events"))).status;
    };

    expect(await tryToOpen(null)).toBe(401);
    expect(await tryToOpen(world.blockedAthleteA)).toBe(401);
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { blockedAt: new Date() } });
    expect(await tryToOpen(world.athleteA)).toBe(401);
    await everythingDelivered();

    expect(contactTab.changes()).toEqual([]);
    expect([world.athleteA, world.blockedAthleteA].map((user) => isOnline(user.id))).toEqual([false, false]);
  });

  it("a Contact blocked with the tab open is told nothing more", async () => {
    await becomeContacts();
    const contactTab = await openTab("otherAthleteA");
    await prisma.user.update({ where: { id: world.otherAthleteA.id }, data: { blockedAt: new Date() } });

    await openTab("athleteA");
    await everythingDelivered();

    expect(contactTab.changes()).toEqual([]);
  });
});

describe("Permissions: /contacts lists only what is of the session user (#409)", () => {
  const NOTHING = { contacts: [], incoming: [], outgoing: [], groupmates: [] };
  const listsOf = async (who: Persona) => {
    signInAs(world[who]);
    const { contacts, incoming, outgoing, groupmates } = await getContactsPage();
    const ids = (people: ContactListItem[]) => people.map((person) => person.id);
    return { contacts: ids(contacts), incoming: ids(incoming), outgoing: ids(outgoing), groupmates: ids(groupmates) };
  };

  it("a request is seen by its two people, each on their side, and by nobody else", async () => {
    await requestContact();

    expect(await listsOf("athleteA")).toEqual({ ...NOTHING, outgoing: [world.otherAthleteA.id] });
    expect(await listsOf("otherAthleteA")).toEqual({ ...NOTHING, incoming: [world.athleteA.id] });
    for (const who of OUTSIDERS) {
      expect(await listsOf(who)).toEqual(NOTHING);
    }
  });

  it("a Contact is seen by its two people and by nobody else", async () => {
    await becomeContacts();

    expect(await listsOf("athleteA")).toEqual({ ...NOTHING, contacts: [world.otherAthleteA.id] });
    expect(await listsOf("otherAthleteA")).toEqual({ ...NOTHING, contacts: [world.athleteA.id] });
    for (const who of OUTSIDERS) {
      expect(await listsOf(who)).toEqual(NOTHING);
    }
  });

  it("gives the nick and the avatar of each person: no email, nor anything else", async () => {
    const fieldsSeenBy = async (who: Persona) => {
      signInAs(world[who]);
      const { contacts, incoming, outgoing, groupmates } = await getContactsPage();
      return [...contacts, ...incoming, ...outgoing, ...groupmates].map((person) => Object.keys(person).sort());
    };
    const onePerson = [["id", "image", "nick"]];

    await shareGroup();
    expect(await listsOf("athleteA")).toEqual({ ...NOTHING, groupmates: [world.otherAthleteA.id] });
    expect(await fieldsSeenBy("athleteA")).toEqual(onePerson);

    signInAs(world.athleteA);
    await succeed(requestContactAction({ targetId: world.otherAthleteA.id }));
    expect(await fieldsSeenBy("athleteA")).toEqual(onePerson);
    expect(await fieldsSeenBy("otherAthleteA")).toEqual(onePerson);

    signInAs(world.otherAthleteA);
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    // An accepted Contact also carries the id of their DM, for the link to /contacts/[id] (#157):
    // the reader is one of its two participants, and it is still no personal data
    expect(await fieldsSeenBy("athleteA")).toEqual([["conversationId", "id", "image", "nick"]]);
  });

  it("signed-out callers and a blocked account are sent out", async () => {
    signInAs(null);
    await expect(getContactsPage()).rejects.toThrow(/^redirect \/auth\/signed-out$/);
    signInAs(world.blockedAthleteA);
    await expect(getContactsPage()).rejects.toThrow("redirect /auth/signed-out?reason=blocked");
  });
});

// Accepted Contacts with an avatar, and one message in their DM
async function chatWithOneMessage(): Promise<string> {
  await becomeContacts();
  await prisma.user.updateMany({
    where: { id: { in: [world.athleteA.id, world.otherAthleteA.id] } },
    data: { image: "avatar.png" },
  });
  const { id } = await prisma.conversation.findFirstOrThrow({
    where: { kind: "dm", participants: { some: { userId: world.athleteA.id } } },
    select: { id: true },
  });
  signInAs(world.athleteA);
  await succeed(postDmMessageAction({ conversationId: id, body: "Texto privado" }));
  return id;
}

// All that a DM page or /contacts may say about the other person
const publicPersonOf = (who: Persona) =>
  prisma.user.findUniqueOrThrow({ where: { id: world[who].id }, select: { id: true, nick: true, image: true } });

const BOTH_SIDES: [Persona, Persona][] = [
  ["athleteA", "otherAthleteA"],
  ["otherAthleteA", "athleteA"],
];

describe("Permissions: the DM page is for its two participants (#409)", () => {
  const open = async (who: Persona, conversationId: string) => {
    signInAs(world[who]);
    return getDmPage(conversationId);
  };

  it.each(BOTH_SIDES)("%s opens it, with the messages and the status of %s", async (who, other) => {
    const dmId = await chatWithOneMessage();
    await openTab(other);

    const page = await open(who, dmId);

    expect(page).toMatchObject({ access: "write", messages: [{ body: "Texto privado" }] });
    expect(page.other).toEqual(await publicPersonOf(other));
    expect(page.onlineIds).toEqual([world[other].id]);
  });

  it("says nothing of the status of who hides it, with a tab open", async () => {
    const dmId = await chatWithOneMessage();
    await openTab("otherAthleteA");
    signInAs(world.otherAthleteA);
    await succeed(updatePrivacyAction({ showOnline: false }));

    expect(await open("athleteA", dmId)).toMatchObject({ access: "write", onlineIds: [] });
  });

  // A report opens the DM to the Admin in /admin/reports only (matrix #2)
  it("is still a 404 for the Admin once one of its messages is reported", async () => {
    const dmId = await chatWithOneMessage();
    const { id } = await prisma.message.findFirstOrThrow({ where: { conversationId: dmId }, select: { id: true } });
    signInAs(world.otherAthleteA);
    await succeed(reportMessageAction({ messageId: id.toString(), reason: "spam" }));

    await expect(open("admin", dmId)).rejects.toThrow(/^404$/);
  });

  it("signed-out callers and a blocked account cannot report one of its messages", async () => {
    const dmId = await chatWithOneMessage();
    const { id } = await prisma.message.findFirstOrThrow({ where: { conversationId: dmId }, select: { id: true } });
    const report = () => reportMessageAction({ messageId: id.toString(), reason: "spam" });

    signInAs(null);
    await expect(report()).rejects.toThrow(/^redirect \/auth\/signed-out$/);
    await prisma.user.update({ where: { id: world.otherAthleteA.id }, data: { blockedAt: new Date() } });
    signInAs(world.otherAthleteA);
    await expect(report()).rejects.toThrow("redirect /auth/signed-out?reason=blocked");
    expect(await prisma.messageReport.count({ where: { messageId: id } })).toBe(0);
  });

  it.each<Persona>(OUTSIDERS)("%s gets the same 404 as for a DM that does not exist", async (who) => {
    const dmId = await chatWithOneMessage();

    for (const id of [dmId, "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60", "not-a-uuid"]) {
      await expect(open(who, id)).rejects.toThrow(/^404$/);
    }
  });

  it("signed-out callers and a blocked account are sent out", async () => {
    const dmId = await chatWithOneMessage();

    signInAs(null);
    await expect(getDmPage(dmId)).rejects.toThrow(/^redirect \/auth\/signed-out$/);
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { blockedAt: new Date() } });
    await expect(open("athleteA", dmId)).rejects.toThrow("redirect /auth/signed-out?reason=blocked");
  });

  it("once the Contact is deleted it is read only, without the avatar nor the online status", async () => {
    const dmId = await chatWithOneMessage();
    await openTab("athleteA");
    await openTab("otherAthleteA");
    signInAs(world.athleteA);
    await succeed(deleteContactAction({ userId: world.otherAthleteA.id }));

    for (const [who, other] of BOTH_SIDES) {
      const page = await open(who, dmId);
      expect(page).toMatchObject({ access: "read", messages: [{ body: "Texto privado" }], onlineIds: [] });
      expect(page.other).toEqual({ ...(await publicPersonOf(other)), image: null });
    }
  });

  it("once the other deletes their account, the history stays with nobody in the header", async () => {
    const dmId = await chatWithOneMessage();
    await prisma.user.delete({ where: { id: world.otherAthleteA.id } });

    const page = await open("athleteA", dmId);

    expect(page).toMatchObject({ access: "read", other: null, onlineIds: [] });
    expect(page.messages).toMatchObject([{ body: "Texto privado" }]);
  });
});

describe("Permissions: the past conversations of /contacts are only one's own (#409)", () => {
  const pastOf = async (who: Persona) => {
    signInAs(world[who]);
    return (await getContactsPage()).pastConversations;
  };

  it("a deleted Contact leaves it to its two people, without the avatar, and to nobody else", async () => {
    const dmId = await chatWithOneMessage();
    signInAs(world.athleteA);
    await succeed(deleteContactAction({ userId: world.otherAthleteA.id }));

    for (const [who, other] of BOTH_SIDES) {
      expect(await pastOf(who)).toEqual([{ conversationId: dmId, other: { ...(await publicPersonOf(other)), image: null } }]);
    }
    for (const who of OUTSIDERS) {
      expect(await pastOf(who)).toEqual([]);
    }
  });

  it("a deleted account leaves it to the other one only", async () => {
    const dmId = await chatWithOneMessage();
    await prisma.user.delete({ where: { id: world.otherAthleteA.id } });

    expect(await pastOf("athleteA")).toEqual([{ conversationId: dmId, other: null }]);
    for (const who of OUTSIDERS) {
      expect(await pastOf(who)).toEqual([]);
    }
  });
});
