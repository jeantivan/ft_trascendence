// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { TRAINING_SESSION_UPDATED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { ensureNotifications, type SeedNotification } from "../../prisma/seed/notifications";

// Users created here share this prefix, so afterEach deletes only them
// (their notifications go too: onDelete Cascade)
const EMAIL_PREFIX = "seed-notifications-";
const PAYLOAD = {
  orgId: "32600000-0000-4000-8000-000000000001",
  sessionId: "32600000-0000-4000-8000-000000000002",
  groupId: "32600000-0000-4000-8000-000000000003",
};

// The demo notifications (#326): the seed runs on every make dev
describe("Integration: ensureNotifications", () => {
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("leaves three rows after two runs, and notify() then gets a higher id (I10)", async () => {
    const athleteA = await prisma.user.create({ data: { email: `${EMAIL_PREFIX}a@example.test` } });
    const athleteB = await prisma.user.create({ data: { email: `${EMAIL_PREFIX}b@example.test` } });
    // Above the sequence's current value: without setval, notify() would get a lower id.
    // Fixed ids would only prove it on a fresh database: the first run moves the sequence for good.
    // The 1000 gap: other files running at the same time also take values from the sequence.
    // BigInt(), not 1000n: tsconfig targets ES2017
    const [{ last_value }] = await prisma.$queryRaw<{ last_value: bigint }[]>`SELECT last_value FROM notifications_id_seq`;
    const ids = [last_value + BigInt(1000), last_value + BigInt(1001), last_value + BigInt(1002)];
    const rows: SeedNotification[] = [
      { id: ids[0], userId: athleteA.id, type: TRAINING_SESSION_UPDATED, payload: PAYLOAD, readAt: null },
      { id: ids[1], userId: athleteA.id, type: TRAINING_SESSION_UPDATED, payload: PAYLOAD, readAt: new Date("2026-12-01T10:00:00.000Z") },
      { id: ids[2], userId: athleteB.id, type: TRAINING_SESSION_UPDATED, payload: PAYLOAD, readAt: null },
    ];

    await ensureNotifications(prisma, rows);
    await ensureNotifications(prisma, rows);

    expect(await prisma.notification.count({ where: { id: { in: ids } } })).toBe(3);
    // The sequence moved past the seed's ids: a new notification never collides with them
    const id = await prisma.$transaction((tx) =>
      notify(tx, { userId: athleteA.id, type: TRAINING_SESSION_UPDATED, payload: PAYLOAD }),
    );
    expect(id).toBeGreaterThan(ids[2]);
  });
});
