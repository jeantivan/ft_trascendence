// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import { readReportAccess } from "@/lib/social/report-access";

// Who may report a message (#156): whoever can read it now, as Marta answered on #156
// (chatAccess or dmAccess give read or write), and never its author
const PREFIX = "report-access-";
// DMs have nothing to find them by, so the tests keep their ids to delete them
const conversationIds: string[] = [];
let counter = 0;

async function createUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
  return user.id;
}

async function post(conversationId: string, authorId: string): Promise<bigint> {
  const message = await prisma.message.create({ data: { conversationId, authorId, body: "Hola" } });
  return message.id;
}

afterEach(async () => {
  // Deleting the conversations and clubs removes their messages, Events and chats (Cascade)
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  conversationIds.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("readReportAccess in a DM", () => {
  // Two Contacts with a DM and one message of the author
  async function dm() {
    const author = await createUser();
    const reporter = await createUser();
    const conversation = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: author }, { userId: reporter }] } },
    });
    conversationIds.push(conversation.id);
    const pair = orderedPair(author, reporter);
    await prisma.contact.create({ data: { ...pair, status: "accepted", requestedBy: author } });
    const messageId = await post(conversation.id, author);
    return { author, reporter, pair, conversationId: conversation.id, messageId };
  }

  it("the other participant may report", async () => {
    const { reporter, messageId } = await dm();

    expect(await readReportAccess(messageId, reporter)).toBe("ok");
  });

  it("still may when the DM is read only: the Contact is gone", async () => {
    const { reporter, pair, messageId } = await dm();
    await prisma.contact.delete({ where: { userA_userB: pair } });

    expect(await readReportAccess(messageId, reporter)).toBe("ok");
  });

  it("someone outside the DM gets none", async () => {
    const { messageId } = await dm();
    const stranger = await createUser();

    expect(await readReportAccess(messageId, stranger)).toBe("none");
  });

  it("the author gets own", async () => {
    const { author, messageId } = await dm();

    expect(await readReportAccess(messageId, author)).toBe("own");
  });
});

describe("readReportAccess in the chat of an Event", () => {
  // A club with a Manager, an Event and its chat, and an admitted Athlete who wrote in it
  async function eventChat() {
    const manager = await createUser();
    const athlete = await createUser();
    const reporter = await createUser();
    const event = await prisma.event.create({
      data: {
        title: "Rodaje del domingo",
        location: "Parque",
        startsAt: new Date("2030-01-02T10:00:00.000Z"),
        organization: { create: { name: `${PREFIX}club-${counter++}`, timezone: "Europe/Madrid" } },
        conversation: { create: { kind: "event" } },
      },
      select: { id: true, orgId: true, conversation: { select: { id: true } } },
    });
    const orgId = event.orgId;
    const conversationId = event.conversation!.id;
    await prisma.membership.create({ data: { userId: manager, orgId, role: "manager" } });
    for (const userId of [athlete, reporter]) {
      await prisma.membership.create({ data: { userId, orgId, role: "athlete" } });
      await prisma.conversationParticipant.create({ data: { conversationId, userId } });
    }
    const messageId = await post(conversationId, athlete);
    return { manager, reporter, orgId, eventId: event.id, conversationId, messageId };
  }

  it("an admitted Athlete and a Manager may report", async () => {
    const { manager, reporter, messageId } = await eventChat();

    expect(await readReportAccess(messageId, reporter)).toBe("ok");
    expect(await readReportAccess(messageId, manager)).toBe("ok");
  });

  it("still may when the chat is read only: withdrawn or expelled, or the Event cancelled", async () => {
    const { reporter, eventId, conversationId, messageId } = await eventChat();
    await prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId, userId: reporter } },
      data: { removedAt: new Date() },
    });
    expect(await readReportAccess(messageId, reporter)).toBe("ok");

    await prisma.event.update({ where: { id: eventId }, data: { cancelledAt: new Date() } });
    expect(await readReportAccess(messageId, reporter)).toBe("ok");
  });

  it("an Athlete of the club never admitted, someone outside it, or one who left gets none", async () => {
    const { reporter, orgId, messageId } = await eventChat();
    const notAdmitted = await createUser();
    await prisma.membership.create({ data: { userId: notAdmitted, orgId, role: "athlete" } });
    const outsider = await createUser();

    expect(await readReportAccess(messageId, notAdmitted)).toBe("none");
    expect(await readReportAccess(messageId, outsider)).toBe("none");

    // Left the club: the chat row stays, the role is gone
    await prisma.membership.delete({ where: { userId_orgId: { userId: reporter, orgId } } });
    expect(await readReportAccess(messageId, reporter)).toBe("none");
  });
});

describe("readReportAccess of a message that does not exist", () => {
  it("is none", async () => {
    const user = await createUser();

    expect(await readReportAccess(BigInt(999_999_999), user)).toBe("none");
  });
});
