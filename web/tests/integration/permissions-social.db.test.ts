// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getDmMessages } from "@/app/api/dms/[conversationId]/messages/route";
import { GET as getEventMessages } from "@/app/api/orgs/[orgId]/events/[eventId]/messages/route";
import { dismissReportAction, withdrawMessageAction } from "@/lib/admin/actions";
import { getReportedConversationForAdmin } from "@/lib/admin/queries";
import {
  cancelEventAction,
  createEventAction,
  requestSpotAction,
  reviewSpotAction,
  withdrawSpotAction,
} from "@/lib/events/actions";
import { deleteEventMessageAction, postEventMessageAction } from "@/lib/events/chat-actions";
import { getEventPage } from "@/lib/events/queries";
import { expelMemberAction } from "@/lib/org/actions";
import { prisma } from "@/lib/prisma";
import {
  acceptContactAction,
  cancelContactAction,
  deleteContactAction,
  rejectContactAction,
  requestContactAction,
} from "@/lib/social/actions";
import { orderedPair } from "@/lib/social/contact-pair";
import { postDmMessageAction } from "@/lib/social/dm-actions";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the Event chat, Contacts, DMs and message reports (#409, matrix #2).
// The real actions, routes, guards and database: only the session is faked. The Events,
// Spot Requests and Contacts are made through their own actions, so each person reaches
// the chat the way the app takes them there.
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

const PREFIX = "permissions-social-";
const SIGNED_OUT = "redirect /auth/signed-out";
const BLOCKED = "redirect /auth/signed-out?reason=blocked";

type Persona = Exclude<keyof PermissionWorld, "clubA" | "clubB">;

let world: PermissionWorld;

beforeEach(async () => {
  world = await createWorld(PREFIX);
});

afterEach(async () => {
  const worldIds = Object.values(world).map((row) => row.id);
  // Neither goes with the users: a DM outlives its participants, and AuditLog has no foreign key
  await prisma.conversation.deleteMany({
    where: { kind: "dm", participants: { some: { userId: { in: worldIds } } } },
  });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: worldIds } } });
  await destroyWorld(PREFIX);
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function thrownBy(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "nothing thrown";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }
  return data;
}

async function succeed(call: Promise<{ success: boolean }>): Promise<void> {
  expect(await call).toMatchObject({ success: true });
}

describe("Permissions: the chat of an Event (#409)", () => {
  let eventId: string;
  // Written by the admitted Athlete
  let messageId: string;

  // Event of club A: athleteA is admitted and has written, otherAthleteA never asked for a spot
  beforeEach(async () => {
    signInAs(world.managerA);
    const created = await createEventAction(world.clubA.id, {
      title: "Rodaje del domingo",
      location: "Parque",
      startsAt: "2090-01-02T10:00",
      sessionId: null,
    });
    if (!created.success) throw new Error(created.error);
    eventId = created.eventId;

    signInAs(world.athleteA);
    await succeed(requestSpotAction({ eventId }));
    signInAs(world.managerA);
    await succeed(reviewSpotAction({ eventId, athleteId: world.athleteA.id, action: "approve" }));

    signInAs(world.athleteA);
    const posted = await postEventMessageAction(world.clubA.id, { eventId, body: "Hola" });
    if (!posted.success) throw new Error(posted.error);
    messageId = posted.data.messageId;
  });

  const read = (orgId = world.clubA.id) =>
    getEventMessages(new Request(`http://localhost/api/orgs/${orgId}/events/${eventId}/messages`), {
      params: Promise.resolve({ orgId, eventId }),
    });
  const post = (orgId = world.clubA.id) => postEventMessageAction(orgId, { eventId, body: "Otro" });
  const remove = (orgId = world.clubA.id) => deleteEventMessageAction(orgId, { eventId, messageId });

  // The first message and nothing else, still there
  async function expectChatUntouched() {
    const messages = await prisma.message.findMany({
      where: { conversation: { eventId } },
      select: { body: true, deletedAt: true },
    });
    expect(messages).toEqual([{ body: "Hola", deletedAt: null }]);
  }

  it("the Manager of the club reads, writes and deletes", async () => {
    signInAs(world.managerA);

    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ access: "write", messages: [{ body: "Hola" }] });
    await succeed(post());
    expect(await remove()).toEqual({ success: true, data: { changed: true } });
  });

  it("an admitted Athlete reads and writes, but deletes nothing, not even their own message", async () => {
    signInAs(world.athleteA);

    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ access: "write", messages: [{ body: "Hola" }] });
    expect(await thrownBy(() => remove())).toBe("403");
    await expectChatUntouched();
    await succeed(post());
  });

  it("an Athlete of the club who was never admitted gets 403 to everything", async () => {
    signInAs(world.otherAthleteA);

    expect((await read()).status).toBe(403);
    expect(await thrownBy(() => post())).toBe("403");
    expect(await thrownBy(() => remove())).toBe("403");
    await expectChatUntouched();
  });

  // The page brings the first messages itself, without going through the route
  it("the page of the Event carries the chat only for who may read it", async () => {
    for (const who of [world.managerA, world.athleteA]) {
      signInAs(who);
      expect(await getEventPage(eventId)).toMatchObject({ chat: { messages: [{ body: "Hola" }] } });
    }
    for (const who of [world.otherAthleteA, world.admin]) {
      signInAs(who);
      expect(JSON.stringify(await getEventPage(eventId))).not.toContain("Hola");
    }
    signInAs(world.managerB);
    expect(await thrownBy(() => getEventPage(eventId))).toBe("404");
  });

  it("the Admin opens and withdraws a message only once it is reported", async () => {
    signInAs(world.admin);
    expect(await getReportedConversationForAdmin(messageId)).toBeNull();
    expect(await withdrawMessageAction(null, form({ messageId }))).toEqual({ ok: false, reason: "not-found" });
    await expectChatUntouched();

    await prisma.messageReport.create({
      data: { messageId: BigInt(messageId), reporterId: world.managerA.id, reason: "spam" },
    });
    expect(await getReportedConversationForAdmin(messageId)).not.toBeNull();
    expect(await thrownBy(() => withdrawMessageAction(null, form({ messageId })))).toBe(
      "redirect /admin/reports?decided=resolved",
    );
    signInAs(world.athleteA);
    expect(await (await read()).json()).toMatchObject({ messages: [{ body: null, deleted: true }] });
  });

  it("a pending Spot Request does not open the chat", async () => {
    signInAs(world.otherAthleteA);
    await succeed(requestSpotAction({ eventId }));

    expect((await read()).status).toBe(403);
    expect(await thrownBy(() => post())).toBe("403");
    await expectChatUntouched();
  });

  it.each<[string, () => Promise<{ success: boolean }>]>([
    [
      "withdrew",
      () => {
        signInAs(world.athleteA);
        return withdrawSpotAction({ eventId });
      },
    ],
    [
      "was expelled from the Event",
      () => {
        signInAs(world.managerA);
        return reviewSpotAction({ eventId, athleteId: world.athleteA.id, action: "expel" });
      },
    ],
  ])("an Athlete who %s keeps reading, but no longer writes", async (_how, leave) => {
    await succeed(leave());
    signInAs(world.athleteA);

    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ access: "read", messages: [{ body: "Hola" }] });
    expect(await post()).toMatchObject({ success: false, error: expect.stringContaining("no escribir") });
    expect(await thrownBy(() => remove())).toBe("403");
    await expectChatUntouched();
  });

  it("an admitted Athlete expelled from the club gets 404 to everything on the next call", async () => {
    signInAs(world.managerA);
    await succeed(expelMemberAction(world.clubA.id, null, form({ userId: world.athleteA.id })));
    signInAs(world.athleteA);

    expect((await read()).status).toBe(404);
    expect(await thrownBy(() => post())).toBe("404");
    expect(await thrownBy(() => remove())).toBe("404");
    await expectChatUntouched();
  });

  // The Admin only withdraws a reported message, from the reports panel (#105)
  it.each<Persona>(["managerB", "athleteB", "loner", "admin"])("%s, not in the club, gets 404 to everything", async (who) => {
    signInAs(world[who]);

    expect((await read()).status).toBe(404);
    expect(await thrownBy(() => post())).toBe("404");
    expect(await thrownBy(() => remove())).toBe("404");
    await expectChatUntouched();
  });

  it("the Manager of club B cannot reach the Event of club A through their own club", async () => {
    signInAs(world.managerB);

    expect((await read(world.clubB.id)).status).toBe(404);
    expect(await thrownBy(() => post(world.clubB.id))).toBe("404");
    expect(await thrownBy(() => remove(world.clubB.id))).toBe("404");
    await expectChatUntouched();
  });

  it("a cancelled Event is read only for everyone, and the Manager can still delete", async () => {
    signInAs(world.managerA);
    await succeed(cancelEventAction({ eventId }));

    for (const who of [world.athleteA, world.managerA]) {
      signInAs(who);
      expect(await (await read()).json()).toMatchObject({ access: "read", messages: [{ body: "Hola" }] });
      expect(await post()).toMatchObject({ success: false, error: expect.stringContaining("cancelado") });
    }
    await expectChatUntouched();
    expect(await remove()).toEqual({ success: true, data: { changed: true } });
  });

  // An admitted Athlete has a row in the chat, like in a DM: without the check on the
  // kind of conversation, the DM side would answer here with its own rules, not the Event's
  it("the DM route and action give 404 for the chat of an Event, cancelled or not", async () => {
    const { id: conversationId } = await prisma.conversation.findUniqueOrThrow({
      where: { eventId },
      select: { id: true },
    });
    const expectNotADm = async () => {
      signInAs(world.athleteA);
      const response = await getDmMessages(new Request(`http://localhost/api/dms/${conversationId}/messages`), {
        params: Promise.resolve({ conversationId }),
      });
      expect(response.status).toBe(404);
      expect(await thrownBy(() => postDmMessageAction({ conversationId, body: "Otro" }))).toBe("404");
    };

    await expectNotADm();
    signInAs(world.managerA);
    await succeed(cancelEventAction({ eventId }));
    await expectNotADm();
    await expectChatUntouched();
  });

  it("signed-out callers and an admitted Athlete blocked meanwhile cannot read, write or delete", async () => {
    signInAs(null);
    expect((await read()).status).toBe(401);
    expect(await thrownBy(() => post())).toBe(SIGNED_OUT);
    expect(await thrownBy(() => remove())).toBe(SIGNED_OUT);

    await prisma.user.update({ where: { id: world.athleteA.id }, data: { blockedAt: new Date() } });
    signInAs(world.athleteA);
    expect((await read()).status).toBe(401);
    expect(await thrownBy(() => post())).toBe(BLOCKED);
    expect(await thrownBy(() => remove())).toBe(BLOCKED);
    await expectChatUntouched();
  });
});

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
async function pendingContact(): Promise<void> {
  await shareGroup();
  signInAs(world.athleteA);
  await succeed(requestContactAction({ targetId: world.otherAthleteA.id }));
}

function contactOfTheTwo() {
  return prisma.contact.findUnique({
    where: { userA_userB: orderedPair(world.athleteA.id, world.otherAthleteA.id) },
    select: { status: true, requestedBy: true },
  });
}

describe("Permissions: Contacts belong to their two people (#409)", () => {
  it("asks someone of a shared Group, in the name of the session user", async () => {
    await pendingContact();

    expect(await contactOfTheTwo()).toEqual({ status: "pending", requestedBy: world.athleteA.id });
  });

  it.each<[Persona, string]>([
    // Same club, no Group in common
    ["managerA", "404"],
    // Another club
    ["managerB", "404"],
    ["athleteB", "404"],
    // In no club: cannot ask anybody
    ["loner", "403"],
    ["admin", "403"],
  ])("%s, who shares no Group with the Athlete, gets %s and no request is saved", async (who, expected) => {
    await shareGroup();
    signInAs(world[who]);

    expect(await thrownBy(() => requestContactAction({ targetId: world.athleteA.id }))).toBe(expected);
    expect(await prisma.contact.count({ where: { requestedBy: world[who].id } })).toBe(0);
  });

  it("refuses a request that names another requester", async () => {
    await shareGroup();
    // Without the extra field this request would go through: only the schema refuses it
    signInAs(world.otherAthleteA);
    const forged = { targetId: world.athleteA.id, requesterId: world.managerB.id };

    expect(await thrownBy(() => requestContactAction(forged))).toBe("404");
    expect(await contactOfTheTwo()).toBeNull();
  });

  it("only the person who was asked accepts or rejects: not who asked", async () => {
    await pendingContact();
    signInAs(world.athleteA);
    const other = { userId: world.otherAthleteA.id };

    expect(await acceptContactAction(other)).toMatchObject({ success: false });
    expect(await rejectContactAction(other)).toMatchObject({ success: false });
    expect(await contactOfTheTwo()).toMatchObject({ status: "pending" });

    signInAs(world.otherAthleteA);
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    expect(await contactOfTheTwo()).toMatchObject({ status: "accepted" });
  });

  it("the person who was asked rejects, and the request is gone", async () => {
    await pendingContact();
    signInAs(world.otherAthleteA);

    await succeed(rejectContactAction({ userId: world.athleteA.id }));
    expect(await contactOfTheTwo()).toBeNull();
  });

  it("only the person who asked cancels", async () => {
    await pendingContact();

    signInAs(world.otherAthleteA);
    expect(await cancelContactAction({ userId: world.athleteA.id })).toMatchObject({ success: false });
    expect(await contactOfTheTwo()).toMatchObject({ status: "pending" });

    signInAs(world.athleteA);
    await succeed(cancelContactAction({ userId: world.otherAthleteA.id }));
    expect(await contactOfTheTwo()).toBeNull();
  });

  it.each<Persona>(["managerA", "managerB", "admin"])("%s cannot touch the request or the Contact of two others", async (who) => {
    const actions = [acceptContactAction, rejectContactAction, cancelContactAction, deleteContactAction];
    const tryEverything = async () => {
      signInAs(world[who]);
      for (const action of actions) {
        for (const person of [world.athleteA, world.otherAthleteA]) {
          expect(await action({ userId: person.id })).toMatchObject({ success: false });
        }
      }
    };
    await pendingContact();
    await tryEverything();
    expect(await contactOfTheTwo()).toMatchObject({ status: "pending" });

    signInAs(world.otherAthleteA);
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    await tryEverything();
    expect(await contactOfTheTwo()).toMatchObject({ status: "accepted" });
  });

  it("signed-out callers and a blocked account cannot request, answer, cancel or delete", async () => {
    await pendingContact();
    const calls = [
      () => requestContactAction({ targetId: world.athleteA.id }),
      () => acceptContactAction({ userId: world.athleteA.id }),
      () => rejectContactAction({ userId: world.athleteA.id }),
      () => cancelContactAction({ userId: world.athleteA.id }),
      () => deleteContactAction({ userId: world.athleteA.id }),
    ];

    signInAs(null);
    for (const call of calls) {
      expect(await thrownBy(call)).toBe(SIGNED_OUT);
    }
    // The person who was asked: they could answer if they were not blocked
    await prisma.user.update({ where: { id: world.otherAthleteA.id }, data: { blockedAt: new Date() } });
    signInAs(world.otherAthleteA);
    for (const call of calls) {
      expect(await thrownBy(call)).toBe(BLOCKED);
    }
    expect(await contactOfTheTwo()).toMatchObject({ status: "pending" });
  });
});

describe("Permissions: a DM belongs to its two Contacts (#409)", () => {
  let dmId: string;
  let messageId: string;

  // Accepting the Contact opens the DM; athleteA has written in it
  beforeEach(async () => {
    await pendingContact();
    signInAs(world.otherAthleteA);
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    const dm = await prisma.conversation.findFirstOrThrow({
      where: { kind: "dm", participants: { some: { userId: world.athleteA.id } } },
      select: { id: true },
    });
    dmId = dm.id;
    signInAs(world.athleteA);
    const posted = await postDmMessageAction({ conversationId: dmId, body: "Texto privado" });
    if (!posted.success) throw new Error(posted.error);
    messageId = posted.data.messageId;
  });

  const read = (conversationId = dmId) =>
    getDmMessages(new Request(`http://localhost/api/dms/${conversationId}/messages`), {
      params: Promise.resolve({ conversationId }),
    });
  const post = (conversationId = dmId) => postDmMessageAction({ conversationId, body: "Otro" });
  const storedMessages = () =>
    prisma.message.findMany({
      where: { conversationId: dmId },
      orderBy: { id: "asc" },
      select: { authorId: true, body: true },
    });
  // The first message and nothing else
  const expectNothingPosted = async () =>
    expect(await storedMessages()).toEqual([{ authorId: world.athleteA.id, body: "Texto privado" }]);

  it.each<Persona>(["athleteA", "otherAthleteA"])("%s, one of the two, reads it and writes in it", async (who) => {
    signInAs(world[who]);
    const response = await read();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ access: "write", messages: [{ body: "Texto privado" }] });
    await succeed(post());
    expect((await storedMessages()).at(-1)).toEqual({ authorId: world[who].id, body: "Otro" });
  });

  it("the author is always the session user, even if the call names the other person", async () => {
    signInAs(world.athleteA);
    const forged = { conversationId: dmId, body: "Suplantado", authorId: world.otherAthleteA.id };

    await succeed(postDmMessageAction(forged));
    expect((await storedMessages()).at(-1)).toEqual({ authorId: world.athleteA.id, body: "Suplantado" });
  });

  it.each<Persona>(["managerA", "managerB", "athleteB", "loner", "admin"])(
    "%s gets the same 404 as for a DM that does not exist, without its text, and cannot write in it",
    async (who) => {
      const missingId = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";
      signInAs(world[who]);
      const response = await read();
      const missing = await read(missingId);

      expect(response.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(await response.text()).toBe(await missing.text());
      expect(await thrownBy(() => post())).toBe("404");
      expect(await thrownBy(() => post(missingId))).toBe("404");
      await expectNothingPosted();
    },
  );

  it("signed-out callers and one of the two blocked meanwhile cannot read it or write in it", async () => {
    signInAs(null);
    expect((await read()).status).toBe(401);
    expect(await thrownBy(() => post())).toBe(SIGNED_OUT);

    await prisma.user.update({ where: { id: world.athleteA.id }, data: { blockedAt: new Date() } });
    signInAs(world.athleteA);
    expect((await read()).status).toBe(401);
    expect(await thrownBy(() => post())).toBe(BLOCKED);
    await expectNothingPosted();
  });

  it("is read only for both once one of them deletes the Contact", async () => {
    signInAs(world.athleteA);
    await succeed(deleteContactAction({ userId: world.otherAthleteA.id }));

    for (const who of [world.athleteA, world.otherAthleteA]) {
      signInAs(who);
      expect(await (await read()).json()).toMatchObject({ access: "read", messages: [{ body: "Texto privado" }] });
      expect(await post()).toEqual({ success: false, error: "No eres contacto de este usuario" });
    }
    await expectNothingPosted();
  });

  it("a new request after deleting the Contact does not open it for writing until it is accepted", async () => {
    signInAs(world.athleteA);
    await succeed(deleteContactAction({ userId: world.otherAthleteA.id }));
    await succeed(requestContactAction({ targetId: world.otherAthleteA.id }));

    for (const who of [world.athleteA, world.otherAthleteA]) {
      signInAs(who);
      expect(await post()).toEqual({ success: false, error: "No eres contacto de este usuario" });
    }
    await expectNothingPosted();

    // The last one signed in is who was asked
    await succeed(acceptContactAction({ userId: world.athleteA.id }));
    await succeed(post());
    expect(await storedMessages()).toHaveLength(2);
  });

  // Matrix #2, "Salir de un club": the accepted Contacts and their DMs stay
  it("someone expelled from their only club still reads it, writes in it and can delete the Contact", async () => {
    signInAs(world.managerA);
    await succeed(expelMemberAction(world.clubA.id, null, form({ userId: world.athleteA.id })));
    signInAs(world.athleteA);

    expect(await (await read()).json()).toMatchObject({ access: "write", messages: [{ body: "Texto privado" }] });
    await succeed(post());
    await succeed(deleteContactAction({ userId: world.otherAthleteA.id }));
    expect(await contactOfTheTwo()).toBeNull();
  });

  describe("and the Admin decides on its reports only", () => {
    const decisions = [dismissReportAction, withdrawMessageAction];
    const report = () =>
      prisma.messageReport.create({
        data: { messageId: BigInt(messageId), reporterId: world.otherAthleteA.id, reason: "harassment" },
      });
    const stored = () =>
      prisma.message.findUniqueOrThrow({
        where: { id: BigInt(messageId) },
        select: { deletedAt: true, reports: { select: { status: true } } },
      });

    it.each<Persona>(["managerA", "athleteA", "otherAthleteA", "loner"])("%s cannot decide on a report", async (who) => {
      await report();
      signInAs(world[who]);

      for (const decide of decisions) {
        expect(await thrownBy(() => decide(null, form({ messageId })))).toBe("404");
      }
      expect(await stored()).toEqual({ deletedAt: null, reports: [{ status: "pending" }] });
    });

    it("signed-out callers and a blocked Admin cannot decide on a report", async () => {
      await report();
      signInAs(null);
      for (const decide of decisions) {
        expect(await thrownBy(() => decide(null, form({ messageId })))).toBe(SIGNED_OUT);
      }
      await prisma.user.update({ where: { id: world.admin.id }, data: { blockedAt: new Date() } });
      signInAs(world.admin);
      for (const decide of decisions) {
        expect(await thrownBy(() => decide(null, form({ messageId })))).toBe(BLOCKED);
      }
      expect(await stored()).toEqual({ deletedAt: null, reports: [{ status: "pending" }] });
    });

    it("the Admin cannot withdraw a message nobody reported", async () => {
      signInAs(world.admin);

      expect(await withdrawMessageAction(null, form({ messageId }))).toEqual({ ok: false, reason: "not-found" });
      expect(await stored()).toEqual({ deletedAt: null, reports: [] });
    });

    it("a report does not let the Admin write in the DM", async () => {
      await report();
      signInAs(world.admin);

      expect(await thrownBy(() => post())).toBe("404");
      await expectNothingPosted();
    });

    it("the Admin dismisses a report, and the message stays", async () => {
      await report();
      signInAs(world.admin);

      expect(await thrownBy(() => dismissReportAction(null, form({ messageId })))).toBe(
        "redirect /admin/reports?decided=dismissed",
      );
      expect(await stored()).toEqual({ deletedAt: null, reports: [{ status: "dismissed" }] });
    });

    it("the Admin withdraws a reported one, and it is audited", async () => {
      await report();
      signInAs(world.admin);

      expect(await thrownBy(() => withdrawMessageAction(null, form({ messageId })))).toBe(
        "redirect /admin/reports?decided=resolved",
      );
      expect(await stored()).toEqual({ deletedAt: expect.any(Date), reports: [{ status: "resolved" }] });
      expect(
        await prisma.auditLog.findMany({
          where: { actorId: world.admin.id },
          select: { action: true, resource: true, resourceId: true },
        }),
      ).toEqual([{ action: "delete", resource: "message", resourceId: messageId }]);
    });
  });
});
