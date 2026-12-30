// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resolveRecipients } from "@/lib/realtime/recipients";
import {
  ANALYTICS_UPDATED_CHANNEL,
  DM_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";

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

// A message of a DM was posted (#155): its participants still in it. Who is no
// longer a Contact (removedAt) keeps reading the history, but is not told live
describe("resolveRecipients for a DM (#155)", () => {
  const DID = (n: string) => `15500000-0000-4000-8000-0000000003${n}`;
  const ALICE = DID("01");
  const BOB = DID("02");
  const REMOVED = DID("03");
  const BLOCKED_155 = DID("04");
  const OUTSIDER = DID("05");
  const USERS_155 = [ALICE, BOB, REMOVED, BLOCKED_155, OUTSIDER];
  const DM = DID("c1");
  // REMOVED deleted the Contact; BLOCKED_155 still has an active row
  const OTHER_DM = DID("c2");
  const CLUB_155 = DID("a1");
  const EVENT_155 = DID("e1");
  const EVENT_CHAT = DID("c3");
  const dmEvent = (conversationId: string) => ({
    channel: DM_MESSAGE_CREATED_CHANNEL,
    payload: { conversationId, messageId: "1" },
  });

  beforeAll(async () => {
    await prisma.user.createMany({
      data: USERS_155.map((id, i) => ({
        id,
        email: `rcp155-${i}@example.test`,
        blockedAt: id === BLOCKED_155 ? new Date("2026-12-01T00:00:00Z") : null,
      })),
    });
    await prisma.conversation.create({
      data: { id: DM, kind: "dm", participants: { create: [{ userId: ALICE }, { userId: BOB }] } },
    });
    await prisma.conversation.create({
      data: {
        id: OTHER_DM,
        kind: "dm",
        participants: {
          create: [{ userId: REMOVED, removedAt: new Date("2026-12-02T00:00:00Z") }, { userId: BLOCKED_155 }],
        },
      },
    });
    // An Event chat where ALICE is an active participant
    await prisma.organization.create({ data: { id: CLUB_155, name: "Club Rcp 155", timezone: "Europe/Madrid" } });
    await prisma.event.create({
      data: {
        id: EVENT_155,
        orgId: CLUB_155,
        title: "Rodaje",
        location: "Parque",
        startsAt: new Date("2030-01-02T10:00:00Z"),
        conversation: { create: { id: EVENT_CHAT, kind: "event", participants: { create: [{ userId: ALICE }] } } },
      },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: CLUB_155 } });
    await prisma.conversation.deleteMany({ where: { id: { in: [DM, OTHER_DM] } } });
    await prisma.user.deleteMany({ where: { id: { in: USERS_155 } } });
  });

  it("delivers a DM notice to its two participants", async () => {
    const canReceive = await resolveRecipients(dmEvent(DM));
    expect(canReceive(ALICE)).toBe(true);
    expect(canReceive(BOB)).toBe(true);
  });

  it("does not deliver it to who is no longer a Contact, a blocked account or someone outside the DM", async () => {
    const inDm = await resolveRecipients(dmEvent(DM));
    expect(inDm(OUTSIDER)).toBe(false);
    const inOtherDm = await resolveRecipients(dmEvent(OTHER_DM));
    expect(inOtherDm(REMOVED)).toBe(false);
    expect(inOtherDm(BLOCKED_155)).toBe(false);
  });

  it("delivers a DM notice with an Event chat id or without a conversation to nobody", async () => {
    const eventChat = await resolveRecipients(dmEvent(EVENT_CHAT));
    expect(eventChat(ALICE)).toBe(false);
    const noConversation = await resolveRecipients({ channel: DM_MESSAGE_CREATED_CHANNEL, payload: { messageId: "1" } });
    expect(noConversation(ALICE)).toBe(false);
  });
});

// Analytics dashboard sync (#441): only the target Athlete (if still an active member
// of the club) and the club's current Managers, never other Athletes, former members,
// blocked accounts, other clubs, or Admins.
describe("resolveRecipients for analytics_updated (#441)", () => {
  const AID = (n: string) => `44100000-0000-4000-8000-0000000001${n}`;
  const MANAGER_441 = AID("01");
  const BLOCKED_MANAGER_441 = AID("02");
  const TARGET_ATHLETE = AID("03");
  const OTHER_ATHLETE = AID("04");
  const BLOCKED_ATHLETE_441 = AID("05");
  const FORMER_ATHLETE = AID("06");
  const OTHER_CLUB_MANAGER_441 = AID("07");
  const ADMIN_441 = AID("08");
  const USERS_441 = [
    MANAGER_441,
    BLOCKED_MANAGER_441,
    TARGET_ATHLETE,
    OTHER_ATHLETE,
    BLOCKED_ATHLETE_441,
    FORMER_ATHLETE,
    OTHER_CLUB_MANAGER_441,
    ADMIN_441,
  ];
  const CLUB_441 = AID("a1");
  const OTHER_CLUB_441 = AID("a2");
  const SESSION_441 = AID("b1");

  beforeAll(async () => {
    await prisma.user.createMany({
      data: USERS_441.map((id, i) => ({
        id,
        email: `rcp441a-${i}@example.test`,
        roleGlobal: id === ADMIN_441 ? "admin" : "user",
        blockedAt:
          id === BLOCKED_MANAGER_441 || id === BLOCKED_ATHLETE_441
            ? new Date("2026-12-01T00:00:00Z")
            : null,
      })),
    });
    await prisma.organization.createMany({
      data: [
        { id: CLUB_441, name: "Club Rcp 441 A", timezone: "Europe/Madrid" },
        { id: OTHER_CLUB_441, name: "Club Rcp 441 B", timezone: "Europe/Madrid" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: MANAGER_441, orgId: CLUB_441, role: "manager" },
        { userId: BLOCKED_MANAGER_441, orgId: CLUB_441, role: "manager" },
        { userId: TARGET_ATHLETE, orgId: CLUB_441, role: "athlete" },
        { userId: OTHER_ATHLETE, orgId: CLUB_441, role: "athlete" },
        { userId: BLOCKED_ATHLETE_441, orgId: CLUB_441, role: "athlete" },
        { userId: FORMER_ATHLETE, orgId: CLUB_441, role: "athlete" },
        { userId: OTHER_CLUB_MANAGER_441, orgId: OTHER_CLUB_441, role: "manager" },
      ],
    });
    await prisma.membership.delete({
      where: { userId_orgId: { userId: FORMER_ATHLETE, orgId: CLUB_441 } },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: [CLUB_441, OTHER_CLUB_441] } } });
    await prisma.user.deleteMany({ where: { id: { in: USERS_441 } } });
  });

  it("delivers analytics_updated only to the target Athlete and active Managers of the club", async () => {
    const canReceive = await resolveRecipients({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: CLUB_441, athleteId: TARGET_ATHLETE, sessionId: SESSION_441 },
    });
    expect(canReceive(TARGET_ATHLETE)).toBe(true);
    expect(canReceive(MANAGER_441)).toBe(true);
    expect(canReceive(OTHER_ATHLETE)).toBe(false);
    expect(canReceive(BLOCKED_MANAGER_441)).toBe(false);
    expect(canReceive(BLOCKED_ATHLETE_441)).toBe(false);
    expect(canReceive(FORMER_ATHLETE)).toBe(false);
    expect(canReceive(OTHER_CLUB_MANAGER_441)).toBe(false);
    expect(canReceive(ADMIN_441)).toBe(false);
  });

  it("does not deliver analytics_updated to a blocked or former target Athlete", async () => {
    const blockedCanReceive = await resolveRecipients({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: CLUB_441, athleteId: BLOCKED_ATHLETE_441, sessionId: SESSION_441 },
    });
    expect(blockedCanReceive(BLOCKED_ATHLETE_441)).toBe(false);
    expect(blockedCanReceive(MANAGER_441)).toBe(true);

    const formerCanReceive = await resolveRecipients({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: CLUB_441, athleteId: FORMER_ATHLETE, sessionId: SESSION_441 },
    });
    expect(formerCanReceive(FORMER_ATHLETE)).toBe(false);
    expect(formerCanReceive(MANAGER_441)).toBe(true);
  });

  it("delivers analytics_updated to nobody when orgId or athleteId is missing", async () => {
    const missingOrg = await resolveRecipients({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { athleteId: TARGET_ATHLETE, sessionId: SESSION_441 },
    });
    expect(missingOrg(MANAGER_441)).toBe(false);
    expect(missingOrg(TARGET_ATHLETE)).toBe(false);

    const missingAthlete = await resolveRecipients({
      channel: ANALYTICS_UPDATED_CHANNEL,
      payload: { orgId: CLUB_441, sessionId: SESSION_441 },
    });
    expect(missingAthlete(MANAGER_441)).toBe(false);
    expect(missingAthlete(TARGET_ATHLETE)).toBe(false);
  });
});

// Health consent / purge sync (#441): only the Athlete itself (if not blocked) and
// active Managers of clubs where that user currently has role "athlete".
describe("resolveRecipients for health_consent_updated (#441)", () => {
  const HID = (n: string) => `44100000-0000-4000-8000-0000000002${n}`;
  const SUBJECT_ATHLETE = HID("01");
  const CLUB_ATH_MANAGER = HID("02");
  const BLOCKED_CLUB_ATH_MANAGER = HID("03");
  const CLUB_ATH_OTHER_ATHLETE = HID("04");
  const CLUB_WHERE_MGR_CO_MANAGER = HID("05");
  const UNRELATED_MANAGER = HID("06");
  const SOLO_ATHLETE = HID("07");
  const BLOCKED_SUBJECT = HID("08");
  const ADMIN_H = HID("09");
  const CROSS_CLUB_ATHLETE_AND_MANAGER = HID("10");
  const USERS_H = [
    SUBJECT_ATHLETE,
    CLUB_ATH_MANAGER,
    BLOCKED_CLUB_ATH_MANAGER,
    CLUB_ATH_OTHER_ATHLETE,
    CLUB_WHERE_MGR_CO_MANAGER,
    UNRELATED_MANAGER,
    SOLO_ATHLETE,
    BLOCKED_SUBJECT,
    ADMIN_H,
    CROSS_CLUB_ATHLETE_AND_MANAGER,
  ];
  const CLUB_AS_ATHLETE = HID("a1");
  const CLUB_AS_MANAGER = HID("a2");
  const CLUB_UNRELATED = HID("a3");
  const CLUB_FORMER = HID("a4");

  beforeAll(async () => {
    await prisma.user.createMany({
      data: USERS_H.map((id, i) => ({
        id,
        email: `rcp441h-${i}@example.test`,
        roleGlobal: id === ADMIN_H ? "admin" : "user",
        blockedAt:
          id === BLOCKED_CLUB_ATH_MANAGER || id === BLOCKED_SUBJECT
            ? new Date("2026-12-01T00:00:00Z")
            : null,
      })),
    });
    await prisma.organization.createMany({
      data: [
        { id: CLUB_AS_ATHLETE, name: "Club Rcp 441 H Ath", timezone: "Europe/Madrid" },
        { id: CLUB_AS_MANAGER, name: "Club Rcp 441 H Mgr", timezone: "Europe/Madrid" },
        { id: CLUB_UNRELATED, name: "Club Rcp 441 H Other", timezone: "Europe/Madrid" },
        { id: CLUB_FORMER, name: "Club Rcp 441 H Former", timezone: "Europe/Madrid" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: SUBJECT_ATHLETE, orgId: CLUB_AS_ATHLETE, role: "athlete" },
        { userId: CLUB_ATH_MANAGER, orgId: CLUB_AS_ATHLETE, role: "manager" },
        { userId: BLOCKED_CLUB_ATH_MANAGER, orgId: CLUB_AS_ATHLETE, role: "manager" },
        { userId: CLUB_ATH_OTHER_ATHLETE, orgId: CLUB_AS_ATHLETE, role: "athlete" },
        { userId: SUBJECT_ATHLETE, orgId: CLUB_AS_MANAGER, role: "manager" },
        { userId: CLUB_WHERE_MGR_CO_MANAGER, orgId: CLUB_AS_MANAGER, role: "manager" },
        { userId: UNRELATED_MANAGER, orgId: CLUB_UNRELATED, role: "manager" },
        { userId: SUBJECT_ATHLETE, orgId: CLUB_FORMER, role: "athlete" },
        { userId: UNRELATED_MANAGER, orgId: CLUB_FORMER, role: "manager" },
        { userId: BLOCKED_SUBJECT, orgId: CLUB_AS_ATHLETE, role: "athlete" },
        { userId: CROSS_CLUB_ATHLETE_AND_MANAGER, orgId: CLUB_AS_ATHLETE, role: "athlete" },
        { userId: CROSS_CLUB_ATHLETE_AND_MANAGER, orgId: CLUB_UNRELATED, role: "manager" },
      ],
    });
    await prisma.membership.delete({
      where: { userId_orgId: { userId: SUBJECT_ATHLETE, orgId: CLUB_FORMER } },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: [CLUB_AS_ATHLETE, CLUB_AS_MANAGER, CLUB_UNRELATED, CLUB_FORMER] } },
    });
    await prisma.user.deleteMany({ where: { id: { in: USERS_H } } });
  });

  it("delivers health_consent_updated only to the Athlete and active Managers of clubs where they are an athlete", async () => {
    const canReceive = await resolveRecipients({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: SUBJECT_ATHLETE },
    });
    expect(canReceive(SUBJECT_ATHLETE)).toBe(true);
    expect(canReceive(CLUB_ATH_MANAGER)).toBe(true);
    expect(canReceive(BLOCKED_CLUB_ATH_MANAGER)).toBe(false);
    expect(canReceive(CLUB_ATH_OTHER_ATHLETE)).toBe(false);
    expect(canReceive(CLUB_WHERE_MGR_CO_MANAGER)).toBe(false);
    expect(canReceive(UNRELATED_MANAGER)).toBe(false);
    expect(canReceive(CROSS_CLUB_ATHLETE_AND_MANAGER)).toBe(false);
    expect(canReceive(ADMIN_H)).toBe(false);
  });

  it("delivers health_consent_updated to an unblocked Athlete with no clubs", async () => {
    const canReceive = await resolveRecipients({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: SOLO_ATHLETE },
    });
    expect(canReceive(SOLO_ATHLETE)).toBe(true);
    expect(canReceive(CLUB_ATH_MANAGER)).toBe(false);
  });

  it("does not deliver health_consent_updated to a blocked Athlete, while still updating active Managers", async () => {
    const canReceive = await resolveRecipients({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: { athleteId: BLOCKED_SUBJECT },
    });
    expect(canReceive(BLOCKED_SUBJECT)).toBe(false);
    expect(canReceive(CLUB_ATH_MANAGER)).toBe(true);
    expect(canReceive(BLOCKED_CLUB_ATH_MANAGER)).toBe(false);
  });

  it("delivers health_consent_updated to nobody when athleteId is missing", async () => {
    const canReceive = await resolveRecipients({
      channel: HEALTH_CONSENT_UPDATED_CHANNEL,
      payload: {},
    });
    expect(canReceive(SUBJECT_ATHLETE)).toBe(false);
    expect(canReceive(CLUB_ATH_MANAGER)).toBe(false);
  });
});
