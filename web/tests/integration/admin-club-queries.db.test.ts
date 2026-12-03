// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { listAdminClubsAndCandidates } from "@/lib/org/admin-club-queries";

// These tests delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const ADMIN_ID = "88888888-8888-4888-8888-888888888881";
const MANAGER_ACTIVE_ID = "88888888-8888-4888-8888-888888888882";
const MANAGER_BLOCKED_ID = "88888888-8888-4888-8888-888888888883";
const ATHLETE_ID = "88888888-8888-4888-8888-888888888884";
const USER_BLOCKED_ID = "88888888-8888-4888-8888-888888888885";
const ORG_ID = "88888888-8888-4888-8888-888888888890";
const GROUP_A_ID = "88888888-8888-4888-8888-888888888891";
const GROUP_B_ID = "88888888-8888-4888-8888-888888888892";

describe("listAdminClubsAndCandidates", () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  afterEach(async () => {
    await db.organization.deleteMany({ where: { id: ORG_ID } });
    await db.user.deleteMany({
      where: {
        id: { in: [ADMIN_ID, MANAGER_ACTIVE_ID, MANAGER_BLOCKED_ID, ATHLETE_ID, USER_BLOCKED_ID] },
      },
    });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("lists clubs with their Managers (including blocked state) and filters candidates to active users", async () => {
    await db.user.createMany({
      data: [
        { id: ADMIN_ID, email: "admin-q@example.test", nick: "AdminQ", roleGlobal: "admin" },
        { id: MANAGER_ACTIVE_ID, email: "mgr-a@example.test", nick: "AnaMgr", roleGlobal: "user" },
        {
          id: MANAGER_BLOCKED_ID,
          email: "mgr-b@example.test",
          nick: "BloqMgr",
          roleGlobal: "user",
          blockedAt: new Date("2026-11-20T00:00:00Z"),
        },
        { id: ATHLETE_ID, email: "ath@example.test", nick: "Carlos", roleGlobal: "user" },
        {
          id: USER_BLOCKED_ID,
          email: "bloq@example.test",
          nick: "BloqUser",
          roleGlobal: "user",
          blockedAt: new Date("2026-11-21T00:00:00Z"),
        },
      ],
    });

    await db.organization.create({
      data: {
        id: ORG_ID,
        name: "Club Admin Query Test",
        description: "Desc",
        timezone: "Europe/Madrid",
        memberships: {
          create: [
            { userId: MANAGER_ACTIVE_ID, role: "manager" },
            { userId: MANAGER_BLOCKED_ID, role: "manager" },
            { userId: ATHLETE_ID, role: "athlete" },
          ],
        },
        groups: {
          create: [
            { id: GROUP_B_ID, name: "Veteranos" },
            {
              id: GROUP_A_ID,
              name: "Avanzado",
              level: "Alto",
              objective: "Maratón",
              members: { create: [{ userId: ATHLETE_ID }] },
            },
          ],
        },
      },
    });

    const workspace = await listAdminClubsAndCandidates(db);

    const club = workspace.clubs.find((c) => c.id === ORG_ID);
    expect(club).toEqual({
      id: ORG_ID,
      name: "Club Admin Query Test",
      description: "Desc",
      timezone: "Europe/Madrid",
      deleteAt: null,
      memberCount: 3,
      managers: [
        { id: MANAGER_ACTIVE_ID, nick: "AnaMgr", email: "mgr-a@example.test", blocked: false },
        { id: MANAGER_BLOCKED_ID, nick: "BloqMgr", email: "mgr-b@example.test", blocked: true },
      ],
      groups: [
        {
          id: GROUP_A_ID,
          orgId: ORG_ID,
          name: "Avanzado",
          level: "Alto",
          objective: "Maratón",
          memberCount: 1,
        },
        {
          id: GROUP_B_ID,
          orgId: ORG_ID,
          name: "Veteranos",
          level: null,
          objective: null,
          memberCount: 0,
        },
      ],
    });

    const candidateIds = workspace.candidates.map((u) => u.id);
    expect(candidateIds).toContain(MANAGER_ACTIVE_ID);
    expect(candidateIds).toContain(ATHLETE_ID);
    expect(candidateIds).not.toContain(ADMIN_ID);
    expect(candidateIds).not.toContain(MANAGER_BLOCKED_ID);
    expect(candidateIds).not.toContain(USER_BLOCKED_ID);
  });
});
