// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resolveRecipients } from "@/lib/realtime/recipients";
import { EVENT_MESSAGE_CREATED_CHANNEL, EVENT_MESSAGE_DELETED_CHANNEL } from "@/lib/realtime/channels";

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

// One Prisma client for the whole file: closed after both describes
afterAll(async () => {
  await prisma.$disconnect();
});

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

// A message of an Event's chat was posted or deleted (#337): the club's current
// Managers and the Athletes admitted now (answer a of #147). Who withdrew keeps
// reading the history, but is not told live
describe("resolveRecipients for the chat of an Event (#337)", () => {
  const CID = (n: string) => `33700000-0000-4000-8000-0000000001${n}`;
  const MANAGER_337 = CID("01");
  const ADMITTED = CID("02");
  const WITHDREW = CID("03");
  const NOT_ADMITTED = CID("04");
  const LEFT_CLUB = CID("05");
  const BLOCKED = CID("06");
  const OTHER_CLUB_MANAGER = CID("07");
  const ADMIN_337 = CID("08");
  const USERS_337 = [MANAGER_337, ADMITTED, WITHDREW, NOT_ADMITTED, LEFT_CLUB, BLOCKED, OTHER_CLUB_MANAGER, ADMIN_337];
  const CLUB_337 = CID("a1");
  const OTHER_CLUB_337 = CID("a2");
  const EVENT_337 = CID("e1");
  const messageEvent = (channel: string) => ({
    channel,
    payload: { orgId: CLUB_337, eventId: EVENT_337, messageId: "1" },
  });

  beforeAll(async () => {
    await prisma.user.createMany({
      data: USERS_337.map((id, i) => ({
        id,
        email: `rcp337-${i}@example.test`,
        roleGlobal: id === ADMIN_337 ? "admin" : "user",
        blockedAt: id === BLOCKED ? new Date("2026-12-01T00:00:00Z") : null,
      })),
    });
    await prisma.organization.createMany({
      data: [
        { id: CLUB_337, name: "Club Rcp 337", timezone: "Europe/Madrid" },
        { id: OTHER_CLUB_337, name: "Club Rcp 337 B", timezone: "Europe/Madrid" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: MANAGER_337, orgId: CLUB_337, role: "manager" },
        { userId: ADMITTED, orgId: CLUB_337, role: "athlete" },
        { userId: WITHDREW, orgId: CLUB_337, role: "athlete" },
        { userId: NOT_ADMITTED, orgId: CLUB_337, role: "athlete" },
        { userId: BLOCKED, orgId: CLUB_337, role: "athlete" },
        { userId: OTHER_CLUB_MANAGER, orgId: OTHER_CLUB_337, role: "manager" },
      ],
    });
    // LEFT_CLUB has no membership any more, but kept an active row in the chat
    await prisma.event.create({
      data: {
        id: EVENT_337,
        orgId: CLUB_337,
        title: "Rodaje",
        location: "Parque",
        startsAt: new Date("2030-01-02T10:00:00Z"),
        conversation: {
          create: {
            kind: "event",
            participants: {
              create: [
                { userId: ADMITTED, removedAt: null },
                { userId: WITHDREW, removedAt: new Date("2026-12-02T00:00:00Z") },
                { userId: LEFT_CLUB, removedAt: null },
                { userId: BLOCKED, removedAt: null },
              ],
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: [CLUB_337, OTHER_CLUB_337] } } });
    await prisma.user.deleteMany({ where: { id: { in: USERS_337 } } });
  });

  for (const channel of [EVENT_MESSAGE_CREATED_CHANNEL, EVENT_MESSAGE_DELETED_CHANNEL]) {
    it(`delivers ${channel} to the club's Managers and the admitted Athletes`, async () => {
      const canReceive = await resolveRecipients(messageEvent(channel));
      expect(canReceive(MANAGER_337)).toBe(true);
      expect(canReceive(ADMITTED)).toBe(true);
    });
    it(`does not deliver ${channel} to who withdrew, was never admitted, left the club, is blocked, another club or the Admin`, async () => {
      const canReceive = await resolveRecipients(messageEvent(channel));
      expect(canReceive(WITHDREW)).toBe(false);
      expect(canReceive(NOT_ADMITTED)).toBe(false);
      expect(canReceive(LEFT_CLUB)).toBe(false);
      expect(canReceive(BLOCKED)).toBe(false);
      expect(canReceive(OTHER_CLUB_MANAGER)).toBe(false);
      expect(canReceive(ADMIN_337)).toBe(false);
    });
  }
  it("delivers a chat notice without its club or Event to nobody", async () => {
    const canReceive = await resolveRecipients({ channel: EVENT_MESSAGE_CREATED_CHANNEL, payload: { orgId: CLUB_337 } });
    expect(canReceive(MANAGER_337)).toBe(false);
  });
});
