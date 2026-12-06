// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resolveRecipients } from "@/lib/realtime/recipients";

// Recipients are looked up in the database when the event is delivered (ADR 0001),
// so these tests need a real Postgres (the rules without a query are in
// tests/unit/realtime/recipients.test.ts): the .db.test.ts name skips them without
// DATABASE_URL_TEST (#83).

const ID = (n: string) => `33600000-0000-4000-8000-0000000001${n}`;
const MANAGER = ID("01");
const ATHLETE = ID("02");
const BLOCKED_ATHLETE = ID("03");
const FORMER_MEMBER = ID("04");
const OTHER_CLUB_ATHLETE = ID("05");
const ADMIN = ID("06");
const USERS = [MANAGER, ATHLETE, BLOCKED_ATHLETE, FORMER_MEMBER, OTHER_CLUB_ATHLETE, ADMIN];
const CLUB = ID("a1");
const OTHER_CLUB = ID("a2");
const EVENT = ID("e1");

const attendeesEvent = {
  channel: "event_attendees_updated",
  payload: { orgId: CLUB, eventId: EVENT, approvedCount: 3 },
};

describe("resolveRecipients (#336)", () => {
  beforeAll(async () => {
    await prisma.user.createMany({
      data: USERS.map((id, i) => ({
        id,
        email: `rcp336-${i}@example.test`,
        nick: `Rcp336${i}`,
        roleGlobal: id === ADMIN ? "admin" : "user",
        blockedAt: id === BLOCKED_ATHLETE ? new Date("2026-12-01T00:00:00Z") : null,
      })),
    });
    await prisma.organization.createMany({
      data: [
        { id: CLUB, name: "Club Rcp 336", timezone: "Europe/Madrid" },
        { id: OTHER_CLUB, name: "Club Rcp 336 B", timezone: "Europe/Madrid" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: MANAGER, orgId: CLUB, role: "manager" },
        { userId: ATHLETE, orgId: CLUB, role: "athlete" },
        { userId: BLOCKED_ATHLETE, orgId: CLUB, role: "athlete" },
        { userId: FORMER_MEMBER, orgId: CLUB, role: "athlete" },
        { userId: OTHER_CLUB_ATHLETE, orgId: OTHER_CLUB, role: "athlete" },
      ],
    });
    // They leave the club before the event is delivered
    await prisma.membership.delete({ where: { userId_orgId: { userId: FORMER_MEMBER, orgId: CLUB } } });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: [CLUB, OTHER_CLUB] } } });
    await prisma.user.deleteMany({ where: { id: { in: USERS } } });
    await prisma.$disconnect();
  });

  it("delivers the number of attendees to the current Managers and Athletes of the club", async () => {
    const canReceive = await resolveRecipients(attendeesEvent);
    expect(canReceive(MANAGER)).toBe(true);
    expect(canReceive(ATHLETE)).toBe(true);
  });

  it("does not deliver it to other clubs, former members, blocked accounts or an Admin who is not a member", async () => {
    const canReceive = await resolveRecipients(attendeesEvent);
    expect(canReceive(OTHER_CLUB_ATHLETE)).toBe(false);
    expect(canReceive(FORMER_MEMBER)).toBe(false);
    expect(canReceive(BLOCKED_ATHLETE)).toBe(false);
    expect(canReceive(ADMIN)).toBe(false);
  });

  // Without its club, Prisma would drop the filter and return the members of every club
  it("delivers the number of attendees to nobody when the event has no club", async () => {
    const canReceive = await resolveRecipients({
      channel: "event_attendees_updated",
      payload: { eventId: EVENT, approvedCount: 3 },
    });
    expect(canReceive(MANAGER)).toBe(false);
    expect(canReceive(OTHER_CLUB_ATHLETE)).toBe(false);
  });
});
