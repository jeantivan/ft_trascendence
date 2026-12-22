// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/events/route";
import { prisma } from "@/lib/prisma";
import { publish } from "@/lib/realtime/publish";
import { notify } from "@/lib/notifications/notify";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { closeListener, RECIPIENTS_TIMEOUT_MS } from "@/lib/realtime/listener";
import { subscribe } from "@/lib/realtime/hub";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
// The real requireApiAuth needs NextAuth and the users table: fake it, so this test
// only checks the realtime path.
vi.mock("@/lib/permissions/require-api-auth", () => ({
  requireApiAuth: vi.fn(),
}));
// Nobody looks at the online status here: it has its own test, presence.db.test.ts (#370)
vi.mock("@/lib/realtime/online-status", () => ({ announceConnectionChange: vi.fn() }));

const testUser = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "runner@example.com",
  nick: "runner",
  roleGlobal: "user" as const,
};
const OTHER_USER_ID = "00000000-0000-0000-0000-000000000002";

// Needs a real Postgres (LISTEN/NOTIFY): the .db.test.ts name lets vitest.config.mts
// skip it without DATABASE_URL_TEST and fail in CI without it (#83).

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, expected: string) {
  const decoder = new TextDecoder();
  let received = "";
  while (!received.includes(expected)) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    received += decoder.decode(value);
  }
  return received;
}

// One listener and one Prisma client for the whole file: close them after both describes
afterAll(async () => {
  await closeListener();
  await prisma.$disconnect();
});

describe("Integration: realtime events", () => {
  beforeEach(() => {
    vi.mocked(requireApiAuth).mockResolvedValue(testUser);
  });
  it("delivers a published event to an open SSE stream", async () => {
    const response = await GET(new Request("http://localhost/api/events"));
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(response.headers.get("X-Accel-Buffering")).toBe("no");
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");
    await prisma.$transaction(async (tx) => {
      await publish(tx, "notification", { notificationId: "42", userId: testUser.id });
    });

    const received = await readUntil(reader, '"notificationId":"42"');
    expect(received).toContain(`event: notification\ndata: {"notificationId":"42","userId":"${testUser.id}"}`);
    await reader.cancel();
  });
  it("does not deliver an event whose transaction rolls back", async () => {
    const response = await GET(new Request("http://localhost/api/events"));
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");

    await expect(
      prisma.$transaction(async (tx) => {
        await publish(tx, "notification", { notificationId: "rolled-back", userId: testUser.id });
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");

    // NOTIFYs arrive in commit order: if the rolled-back one had been sent,
    // it would show up before this one.
    await prisma.$transaction(async (tx) => {
      await publish(tx, "notification", { notificationId: "after", userId: testUser.id });
    });
    const received = await readUntil(reader, '"notificationId":"after"');
    expect(received).not.toContain("rolled-back");

    await reader.cancel();
  });
  it("delivers a notification only to the stream of its user", async () => {
    const response = await GET(new Request("http://localhost/api/events"));
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");

    // publish() directly, not notify(): this checks the recipients rule on the stream, and
    // testUser only exists in the requireApiAuth mock, not in the database
    await prisma.$transaction(async (tx) => {
      await publish(tx, "notification", { notificationId: "1", userId: OTHER_USER_ID });
    });
    // Commit order again: the other user's one would show up before this one
    await prisma.$transaction(async (tx) => {
      await publish(tx, "notification", { notificationId: "2", userId: testUser.id });
    });
    const received = await readUntil(reader, '"notificationId":"2"');

    expect(received).toContain('"notificationId":"2"');
    expect(received).not.toContain('"notificationId":"1"');

    await reader.cancel();
  });
  // ADR 0001: the id is "<last message id>-<last notification id>". No messages yet (#155)
  it("sends a notification with the cursor id 0-<notificationId>", async () => {
    const response = await GET(new Request("http://localhost/api/events"));
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");

    await prisma.$transaction(async (tx) => {
      await publish(tx, "notification", { notificationId: "42", userId: testUser.id });
    });
    const received = await readUntil(reader, '"notificationId":"42"');

    expect(received).toContain(
      `id: 0-42\nevent: notification\ndata: {"notificationId":"42","userId":"${testUser.id}"}\n\n`,
    );

    await reader.cancel();
  });
  // Without an id line the browser keeps the last cursor it saw (ADR 0001)
  it("sends resync without an id line", async () => {
    const response = await GET(new Request("http://localhost/api/events"));
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");

    await prisma.$transaction(async (tx) => {
      await publish(tx, "resync", {});
    });
    const received = await readUntil(reader, "event: resync");

    // Each SSE event ends with a blank line: split them and take the resync one
    const resyncEvent = received.split("\n\n").find((event) => event.includes("event: resync"));
    expect(resyncEvent).toBe("event: resync\ndata: {}");

    await reader.cancel();
  });
  it("delivers what notify() publishes to the stream of its user", async () => {
    // notify() reads the user from the database, so the mock alone is not enough
    const user = await prisma.user.create({
      data: { email: "realtime-notify-test@example.com", notificationsEnabled: true },
    });
    vi.mocked(requireApiAuth).mockResolvedValue({ ...testUser, id: user.id });
    try {
      const response = await GET(new Request("http://localhost/api/events"));
      const body = response.body;
      if (!body) {
        throw new Error("the SSE response has no body");
      }
      const reader = body.getReader();
      await readUntil(reader, ": connected");

      const id = await prisma.$transaction((tx) =>
        notify(tx, { userId: user.id, type: "contact_request", payload: { contactId: OTHER_USER_ID } }),
      );
      expect(id).not.toBe(null);
      const received = await readUntil(reader, `"notificationId":"${id}"`);

      expect(received).toContain(`event: notification\ndata: {"notificationId":"${id}","userId":"${user.id}"}`);
      await reader.cancel();
    } finally {
      // Its notifications go too (onDelete Cascade)
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
  it("answers 401 without opening a stream when requireApiAuth rejects", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(
      Response.json({ error: "Unauthorized" }, { status: 401 }),
    );

    const response = await GET(new Request("http://localhost/api/events"));

    expect(response.status).toBe(401);
    expect(response.headers.get("Content-Type")).not.toBe("text/event-stream");
  });
});

// Recipients are looked up once per event when it is delivered (ADR 0001, #336)
describe("Integration: realtime recipients on the stream (#336)", () => {
  const ID = (n: string) => `33600000-0000-4000-8000-0000000002${n}`;
  const MEMBER = ID("01");
  const OUTSIDER = ID("02");
  const CLUB = ID("a1");
  const EVENT = ID("e1");
  const attendees = (approvedCount: number) => ({ orgId: CLUB, eventId: EVENT, approvedCount });

  async function openStreamAs(userId: string) {
    vi.mocked(requireApiAuth).mockResolvedValueOnce({ ...testUser, id: userId });
    const response = await GET(new Request("http://localhost/api/events"));
    const body = response.body;
    if (!body) {
      throw new Error("the SSE response has no body");
    }
    const reader = body.getReader();
    await readUntil(reader, ": connected");
    return reader;
  }

  async function publishCommitted(channel: string, payload: Record<string, string | number>) {
    await prisma.$transaction(async (tx) => {
      await publish(tx, channel, payload);
    });
  }

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [
        { id: MEMBER, email: "rte336-member@example.test", nick: "Rte336Member" },
        { id: OUTSIDER, email: "rte336-outsider@example.test", nick: "Rte336Outsider" },
      ],
    });
    await prisma.organization.create({ data: { id: CLUB, name: "Club Rte 336", timezone: "Europe/Madrid" } });
    await prisma.membership.create({ data: { userId: MEMBER, orgId: CLUB, role: "athlete" } });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: CLUB } });
    await prisma.user.deleteMany({ where: { id: { in: [MEMBER, OUTSIDER] } } });
  });

  it("delivers the attendees count to a member of the club and not to someone outside it", async () => {
    const member = await openStreamAs(MEMBER);
    const outsider = await openStreamAs(OUTSIDER);

    await publishCommitted(EVENT_ATTENDEES_CHANNEL, attendees(5));
    // Commit order: had the outsider got the count, it would come before this one
    await publishCommitted("notification", { notificationId: "336-1", userId: OUTSIDER });

    const toMember = await readUntil(member, '"approvedCount":5');
    const toOutsider = await readUntil(outsider, '"notificationId":"336-1"');
    expect(toMember).toContain(
      `event: ${EVENT_ATTENDEES_CHANNEL}\ndata: {"orgId":"${CLUB}","eventId":"${EVENT}","approvedCount":5}`,
    );
    expect(toOutsider).not.toContain(EVENT_ATTENDEES_CHANNEL);

    await member.cancel();
    await outsider.cancel();
  });
  it("delivers an event of a channel without a recipients rule to nobody", async () => {
    const member = await openStreamAs(MEMBER);

    await publishCommitted("no_rule_channel", { orgId: CLUB });
    await publishCommitted("notification", { notificationId: "336-2", userId: MEMBER });

    const received = await readUntil(member, '"notificationId":"336-2"');
    expect(received).not.toContain("no_rule_channel");

    await member.cancel();
  });
  it("keeps the commit order when looking up the recipients of an event is slow", async () => {
    const findMany = prisma.membership.findMany.bind(prisma.membership);
    const slowLookup = vi.spyOn(prisma.membership, "findMany").mockImplementation((async (
      ...args: Parameters<typeof findMany>
    ) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return findMany(...args);
    }) as unknown as typeof findMany);
    const member = await openStreamAs(MEMBER);

    await publishCommitted(EVENT_ATTENDEES_CHANNEL, attendees(6));
    await publishCommitted("notification", { notificationId: "336-3", userId: MEMBER });

    const received = await readUntil(member, '"notificationId":"336-3"');
    expect(slowLookup).toHaveBeenCalled();
    expect(received).toContain('"approvedCount":6');
    expect(received.indexOf('"approvedCount":6')).toBeLessThan(received.indexOf('"notificationId":"336-3"'));

    await member.cancel();
  });
  it("delivers an event to nobody when its recipients lookup fails, and the next one still arrives", async () => {
    const failedLookup = vi.spyOn(prisma.membership, "findMany").mockRejectedValueOnce(new Error("lookup failed"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const member = await openStreamAs(MEMBER);

    await publishCommitted(EVENT_ATTENDEES_CHANNEL, attendees(7));
    await publishCommitted("notification", { notificationId: "336-4", userId: MEMBER });

    const received = await readUntil(member, '"notificationId":"336-4"');
    expect(failedLookup).toHaveBeenCalled();
    expect(received).not.toContain('"approvedCount":7');
    expect(logged).toHaveBeenCalled();

    await member.cancel();
  });
  it("keeps delivering after a subscriber throws", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let thrown = false;
    const unsubscribeFaulty = subscribe(() => {
      if (!thrown) {
        thrown = true;
        throw new Error("faulty subscriber");
      }
    });
    const member = await openStreamAs(MEMBER);
    try {
      await publishCommitted("notification", { notificationId: "336-5", userId: MEMBER });
      await publishCommitted("notification", { notificationId: "336-6", userId: MEMBER });

      const received = await readUntil(member, '"notificationId":"336-6"');
      expect(thrown).toBe(true);
      expect(received).toContain('"notificationId":"336-6"');
      expect(logged).toHaveBeenCalled();
    } finally {
      unsubscribeFaulty();
      await member.cancel();
    }
  });
  it(
    "delivers an event to nobody when its recipients lookup never answers, and the next one still arrives",
    async () => {
      const stuckLookup = vi.spyOn(prisma.membership, "findMany").mockReturnValueOnce(new Promise(() => {}) as never);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const member = await openStreamAs(MEMBER);

      await publishCommitted(EVENT_ATTENDEES_CHANNEL, attendees(8));
      await publishCommitted("notification", { notificationId: "336-7", userId: MEMBER });

      const received = await readUntil(member, '"notificationId":"336-7"');
      expect(stuckLookup).toHaveBeenCalled();
      expect(received).not.toContain('"approvedCount":8');
      expect(logged).toHaveBeenCalled();

      await member.cancel();
    },
    RECIPIENTS_TIMEOUT_MS + 5_000,
  );
});
