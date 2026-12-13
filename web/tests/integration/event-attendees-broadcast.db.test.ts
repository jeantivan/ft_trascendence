// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { publishEventAttendees } from "@/lib/events/publish-event-attendees";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { closeListener, ensureListener } from "@/lib/realtime/listener";

// Needs a real Postgres (LISTEN/NOTIFY): the .db.test.ts name lets vitest.config.mts
// skip it without DATABASE_URL_TEST and fail in CI without it (#83).

const ORG_ID = "33600000-0000-4000-8000-0000000000a1";
const EVENT_ID = "33600000-0000-4000-8000-0000000000e1";
const OTHER_EVENT_ID = "33600000-0000-4000-8000-0000000000e2";
const ATHLETES = [1, 2, 3, 4, 5].map((n) => `33600000-0000-4000-8000-00000000000${n}`);

// Collects what the hub hands to the SSE streams, and waits for an event by its eventId
function listen() {
  const received: RealtimeEvent[] = [];
  const unsubscribe = subscribe((event) => {
    received.push(event);
  });
  async function waitForEvent(eventId: string) {
    for (let i = 0; i < 100; i++) {
      const found = received.find((event) => event.payload.eventId === eventId);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`no realtime event for ${eventId}`);
  }
  return { received, unsubscribe, waitForEvent };
}

describe("publishEventAttendees (#336)", () => {
  let listener: ReturnType<typeof listen> | undefined;

  beforeAll(async () => {
    await ensureListener();
    await prisma.user.createMany({
      data: ATHLETES.map((id, i) => ({ id, email: `ath336-${i}@example.test`, nick: `Ath336${i}` })),
    });
    await prisma.organization.create({
      data: { id: ORG_ID, name: "Club 336", timezone: "Europe/Madrid" },
    });
    await prisma.event.createMany({
      data: [EVENT_ID, OTHER_EVENT_ID].map((id) => ({
        id,
        orgId: ORG_ID,
        title: "Rodaje 336",
        location: "Retiro",
        startsAt: new Date("2030-01-01T08:00:00Z"),
      })),
    });
    // Two approved and one of each other status: only the approved ones count
    await prisma.spotRequest.createMany({
      data: [
        { eventId: EVENT_ID, userId: ATHLETES[0], status: "approved" },
        { eventId: EVENT_ID, userId: ATHLETES[1], status: "approved" },
        { eventId: EVENT_ID, userId: ATHLETES[2], status: "pending" },
        { eventId: EVENT_ID, userId: ATHLETES[3], status: "withdrawn" },
        { eventId: EVENT_ID, userId: ATHLETES[4], status: "rejected" },
      ],
    });
  });

  afterEach(() => {
    listener?.unsubscribe();
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: ORG_ID } });
    await prisma.user.deleteMany({ where: { id: { in: ATHLETES } } });
    await closeListener();
    await prisma.$disconnect();
  });

  it("announces the number of approved Spot Requests, with ids and the number only", async () => {
    listener = listen();

    await prisma.$transaction(async (tx) => {
      await publishEventAttendees(tx, ORG_ID, EVENT_ID);
    });

    const event = await listener.waitForEvent(EVENT_ID);
    expect(event).toEqual({
      channel: "event_attendees_updated",
      payload: { orgId: ORG_ID, eventId: EVENT_ID, approvedCount: 2 },
    });
  });

  it("announces nothing when the transaction rolls back", async () => {
    listener = listen();

    await expect(
      prisma.$transaction(async (tx) => {
        await publishEventAttendees(tx, ORG_ID, EVENT_ID);
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");
    // A committed announcement after it: once this one arrives, the rolled-back one
    // would have arrived before it if it had been sent
    await prisma.$transaction(async (tx) => {
      await publishEventAttendees(tx, ORG_ID, OTHER_EVENT_ID);
    });
    await listener.waitForEvent(OTHER_EVENT_ID);

    expect(listener.received.filter((event) => event.payload.eventId === EVENT_ID)).toEqual([]);
  });
});
