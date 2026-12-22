// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_REPORT_CREATED } from "@/lib/notifications/catalog";
import { requireAuth } from "@/lib/permissions/require-auth";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "@/lib/social/contact-pair";
import { reportMessageAction } from "@/lib/social/report-actions";

// The real action and database (#156): only the session and Next's 404 are faked.
// Who may report is covered row by row in report-access.db.test.ts
vi.mock("server-only", () => ({}));
vi.mock("@/lib/permissions/require-auth", () => ({ requireAuth: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: (): never => {
    throw new Error("404");
  },
}));

const PREFIX = "report-message-action-";
const conversationIds: string[] = [];
let counter = 0;

async function createUser(roleGlobal: "user" | "admin" = "user"): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com`, roleGlobal } });
  return user.id;
}

function signInAs(id: string, roleGlobal: "user" | "admin" = "user") {
  vi.mocked(requireAuth).mockResolvedValue({ id, email: "x@example.test", nick: "x", roleGlobal });
}

async function thrownBy(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "nothing thrown";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// The notices of these users only: other test files add their own Admins
async function noticesOf(userIds: string[]) {
  return prisma.notification.findMany({
    where: { userId: { in: userIds } },
    orderBy: { userId: "asc" },
    select: { userId: true, type: true, payload: true },
  });
}

let author: string;
let reporter: string;
let messageId: string;

// Two Contacts with a DM and one message of the author
beforeEach(async () => {
  author = await createUser();
  reporter = await createUser();
  const conversation = await prisma.conversation.create({
    data: { kind: "dm", participants: { create: [{ userId: author }, { userId: reporter }] } },
  });
  conversationIds.push(conversation.id);
  await prisma.contact.create({ data: { ...orderedPair(author, reporter), status: "accepted", requestedBy: author } });
  const message = await prisma.message.create({ data: { conversationId: conversation.id, authorId: author, body: "Hola" } });
  messageId = message.id.toString();
});

afterEach(async () => {
  vi.clearAllMocks();
  // Deleting the conversations removes their messages and reports (Cascade); the users take their notices
  await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  conversationIds.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("reportMessageAction (#156)", () => {
  it("makes the report and tells every Admin with ids only", async () => {
    const admins = [await createUser("admin"), await createUser("admin")].sort();
    signInAs(reporter);

    const result = await reportMessageAction({ messageId, reason: "harassment" });

    expect(result).toEqual({ success: true, data: { reportId: expect.any(String) } });
    const reportId = result.success ? result.data.reportId : "";
    expect(await prisma.messageReport.findMany({ where: { messageId: BigInt(messageId) }, select: { id: true, reporterId: true, reason: true } }))
      .toEqual([{ id: reportId, reporterId: reporter, reason: "harassment" }]);
    expect(await noticesOf([...admins, reporter, author])).toEqual(
      admins.map((userId) => ({ userId, type: MESSAGE_REPORT_CREATED, payload: { reportId, messageId } })),
    );
  });

  it("an Admin who reports in their own DM is not told", async () => {
    const adminReporter = await createUser("admin");
    const conversation = await prisma.conversation.create({
      data: { kind: "dm", participants: { create: [{ userId: author }, { userId: adminReporter }] } },
    });
    conversationIds.push(conversation.id);
    const message = await prisma.message.create({ data: { conversationId: conversation.id, authorId: author, body: "Hola" } });
    signInAs(adminReporter, "admin");

    const result = await reportMessageAction({ messageId: message.id.toString(), reason: "spam" });

    expect(result.success).toBe(true);
    expect(await noticesOf([adminReporter])).toEqual([]);
  });

  it("a second report of the same message is refused and tells no one again", async () => {
    const admin = await createUser("admin");
    signInAs(reporter);
    await reportMessageAction({ messageId, reason: "spam" });

    const again = await reportMessageAction({ messageId, reason: "other" });

    expect(again).toEqual({ success: false, error: "Ya has denunciado este mensaje" });
    expect(await noticesOf([admin])).toHaveLength(1);
  });

  it("the author cannot report their own message", async () => {
    signInAs(author);

    expect(await reportMessageAction({ messageId, reason: "spam" })).toEqual({
      success: false,
      error: "No puedes denunciar tu propio mensaje",
    });
    expect(await prisma.messageReport.count({ where: { messageId: BigInt(messageId) } })).toBe(0);
  });

  it("is 404 for someone outside the DM, a withdrawn message, and an id that is not one", async () => {
    const stranger = await createUser();
    signInAs(stranger);
    expect(await thrownBy(() => reportMessageAction({ messageId, reason: "spam" }))).toBe("404");

    signInAs(reporter);
    expect(await thrownBy(() => reportMessageAction({ messageId: "abc", reason: "spam" }))).toBe("404");
    expect(await thrownBy(() => reportMessageAction({ messageId: "0", reason: "spam" }))).toBe("404");
    expect(await thrownBy(() => reportMessageAction({ messageId: "9".repeat(19), reason: "spam" }))).toBe("404");

    await prisma.message.update({ where: { id: BigInt(messageId) }, data: { deletedAt: new Date() } });
    expect(await thrownBy(() => reportMessageAction({ messageId, reason: "spam" }))).toBe("404");
    expect(await prisma.messageReport.count({ where: { messageId: BigInt(messageId) } })).toBe(0);
  });

  it("a reason outside the list is an error on the form", async () => {
    signInAs(reporter);

    expect(await reportMessageAction({ messageId, reason: "aburrido" })).toEqual({
      success: false,
      error: "Elige un motivo de la lista",
    });
  });
});
