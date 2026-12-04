// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { MessageReportStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { hasPendingReports } from "@/lib/social/has-pending-reports";

const PREFIX = "has-pending-reports-";
let counter = 0;

// An Event of a new club with its chat and one message in it. Returns the ids
async function createEventWithMessage(): Promise<{ eventId: string; messageId: bigint }> {
  const event = await prisma.event.create({
    data: {
      title: "Rodaje",
      location: "Parque",
      startsAt: new Date("2030-01-02T10:00:00.000Z"),
      organization: { create: { name: `${PREFIX}${counter++}`, timezone: "Europe/Madrid" } },
      conversation: { create: { kind: "event", messages: { create: { body: "Hola" } } } },
    },
    select: { id: true, conversation: { select: { messages: { select: { id: true } } } } },
  });
  return { eventId: event.id, messageId: event.conversation!.messages[0].id };
}

async function report(messageId: bigint, status: MessageReportStatus) {
  const reporter = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
  await prisma.messageReport.create({
    data: { messageId, reporterId: reporter.id, reason: "spam", status },
  });
}

// Called as #327 will call it: inside a transaction
function check(eventId: string): Promise<boolean> {
  return prisma.$transaction((tx) => hasPendingReports(tx, eventId));
}

afterEach(async () => {
  // Deleting the club removes its Events, chats, messages and reports (Cascade)
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("hasPendingReports", () => {
  it("is false for an Event whose chat has no report", async () => {
    const { eventId } = await createEventWithMessage();
    expect(await check(eventId)).toBe(false);
  });

  it("is true when a message of the Event's chat has a pending report", async () => {
    const { eventId, messageId } = await createEventWithMessage();
    await report(messageId, "pending");
    expect(await check(eventId)).toBe(true);
  });

  it("is false when every report is already decided", async () => {
    const { eventId, messageId } = await createEventWithMessage();
    await report(messageId, "dismissed");
    await report(messageId, "resolved");
    expect(await check(eventId)).toBe(false);
  });

  it("does not count a pending report of another Event's chat", async () => {
    const { eventId } = await createEventWithMessage();
    const other = await createEventWithMessage();
    await report(other.messageId, "pending");
    expect(await check(eventId)).toBe(false);
  });
});
