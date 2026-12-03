// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { findInviteeIdByEmail, listClubGroupPeople, listClubMembersAndPending } from "@/lib/org/manager-club-queries";

const PREFIX = "manager-club-queries-";
let counter = 0;

async function createUser(suffix: string, nick: string | null = null) {
  return prisma.user.create({
    data: {
      email: `${PREFIX}${counter++}-${suffix}@example.com`,
      nick,
    },
  });
}

afterEach(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("findInviteeIdByEmail", () => {
  it("finds a user id trimming and lowercasing the email", async () => {
    const user = await createUser("invitee", "Atleta");

    const found = await findInviteeIdByEmail(`  ${user.email.toUpperCase()} `, prisma);

    expect(found).toBe(user.id);
  });

  it("returns null when no account uses that email", async () => {
    await expect(findInviteeIdByEmail(`${PREFIX}missing@example.com`, prisma)).resolves.toBeNull();
  });
});

describe("listClubMembersAndPending", () => {
  it("lists club members (Managers first) and splits pending requests and invitations", async () => {
    const athlete = await createUser("athlete", "Atleta Uno");
    const manager = await createUser("manager", null);
    const requester = await createUser("requester", "Aspirante");
    const invited = await createUser("invited", "Invitado");
    const resolved = await createUser("resolved", "Resuelto");
    const outsider = await createUser("outsider", "Otro");

    const club = await prisma.organization.create({
      data: {
        name: `${PREFIX}${counter++}`,
        timezone: "Europe/Madrid",
        memberships: {
          create: [
            { userId: athlete.id, role: "athlete", joinedAt: new Date("2026-01-01T10:00:00Z") },
            { userId: manager.id, role: "manager", joinedAt: new Date("2026-01-02T10:00:00Z") },
          ],
        },
        membershipRequests: {
          create: [
            { userId: requester.id, kind: "request", status: "pending", createdBy: requester.id },
            { userId: invited.id, kind: "invite", status: "pending", createdBy: manager.id },
            { userId: resolved.id, kind: "request", status: "rejected", createdBy: resolved.id },
          ],
        },
      },
    });

    await prisma.organization.create({
      data: {
        name: `${PREFIX}${counter++}-other`,
        timezone: "Europe/Madrid",
        memberships: { create: [{ userId: outsider.id, role: "athlete" }] },
        membershipRequests: {
          create: [{ userId: outsider.id, kind: "request", status: "pending", createdBy: outsider.id }],
        },
      },
    });

    const data = await listClubMembersAndPending(club.id.toUpperCase(), prisma);

    expect(data.members.map((m) => ({ id: m.id, role: m.role, nick: m.nick, email: m.email }))).toEqual([
      { id: manager.id, role: "manager", nick: null, email: manager.email },
      { id: athlete.id, role: "athlete", nick: "Atleta Uno", email: athlete.email },
    ]);
    expect(data.pendingRequests).toMatchObject([
      { userId: requester.id, email: requester.email, nick: "Aspirante" },
    ]);
    expect(data.pendingInvitations).toEqual([
      {
        requestId: expect.any(String),
        email: invited.email,
        createdAt: expect.any(Date),
      },
    ]);
    expect(data.pendingInvitations[0]).not.toHaveProperty("nick");
    expect(data.pendingInvitations[0]).not.toHaveProperty("userId");
  });
});

describe("listClubGroupPeople", () => {
  it("lists the members of each Group and the club's Athletes by name, not other clubs or Managers", async () => {
    const ana = await createUser("ana", "Ana");
    const luis = await createUser("luis", null);
    const manager = await createUser("group-manager", "Mgr");
    const stranger = await createUser("stranger", "Otra");

    const club = await prisma.organization.create({
      data: {
        name: `${PREFIX}${counter++}`,
        timezone: "Europe/Madrid",
        memberships: {
          create: [
            { userId: luis.id, role: "athlete" },
            { userId: ana.id, role: "athlete" },
            { userId: manager.id, role: "manager" },
          ],
        },
      },
    });
    const group = await prisma.group.create({
      data: { orgId: club.id, name: "Avanzado", members: { create: [{ userId: luis.id }, { userId: ana.id }] } },
    });
    const emptyGroup = await prisma.group.create({ data: { orgId: club.id, name: "Vacío" } });
    const otherClub = await prisma.organization.create({
      data: {
        name: `${PREFIX}${counter++}`,
        timezone: "Europe/Madrid",
        memberships: { create: [{ userId: stranger.id, role: "athlete" }] },
      },
    });
    await prisma.group.create({ data: { orgId: otherClub.id, name: "Ajeno" } });

    const people = await listClubGroupPeople(club.id.toUpperCase(), prisma);

    expect(Object.keys(people.membersByGroup).sort()).toEqual([group.id, emptyGroup.id].sort());
    expect(people.membersByGroup[group.id].map((p) => p.userId)).toEqual([ana.id, luis.id].sort((a, b) => {
      const name = (id: string) => (id === ana.id ? "Ana" : luis.email);
      return name(a).localeCompare(name(b));
    }));
    expect(people.membersByGroup[emptyGroup.id]).toEqual([]);
    expect(people.athletes.map((p) => p.userId).sort()).toEqual([ana.id, luis.id].sort());
    expect(people.athletes).toContainEqual({ userId: luis.id, email: luis.email, nick: null });
  });
});
