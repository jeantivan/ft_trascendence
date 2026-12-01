// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  NotClubAthleteError,
  PrismaGroupRepository,
} from "@/lib/org/group-repository";
import { BlockedAccountError } from "@/lib/org/organization-repository";
import { runGroupRepositoryContract } from "../support/group-repository-contract";

const PREFIX = "group-repository-";
const repository = new PrismaGroupRepository(prisma);
const clubIds: string[] = [];
let counter = 0;

async function createClub(): Promise<string> {
  const club = await prisma.organization.create({
    data: { name: `${PREFIX}club-${counter++}-${Date.now()}`, timezone: "Europe/Madrid" },
  });
  clubIds.push(club.id);
  return club.id;
}

async function createUser(role: "athlete" | "manager" | "none", orgId?: string): Promise<string> {
  const user = await prisma.user.create({ data: { email: `${PREFIX}${counter++}@example.com` } });
  if (role !== "none" && orgId) {
    await prisma.membership.create({ data: { userId: user.id, orgId, role } });
  }
  return user.id;
}

const INPUT = { name: "Grupo", level: "Intermedio", objective: "Maratón" };

afterEach(async () => {
  // Sessions block deleting a club (onDelete: Restrict), so they go first
  await prisma.trainingSession.deleteMany({ where: { orgId: { in: clubIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: clubIds } } });
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: users.map((user) => user.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  clubIds.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

runGroupRepositoryContract("Prisma", () => ({ repo: repository, createClub, createUser }));

// What the contract cannot see: Contacts, sessions, audit rows and locks only exist in the database
describe("PrismaGroupRepository", () => {
  // userA < userB in the table: the pair is stored with the smaller id first
  async function pendingContact(x: string, y: string): Promise<void> {
    const [userA, userB] = x < y ? [x, y] : [y, x];
    await prisma.contact.create({ data: { userA, userB, requestedBy: x, status: "pending" } });
  }

  it("deleteGroup cancels the pending Contact of two Athletes who shared only that Group", async () => {
    const orgId = await createClub();
    const [x, y] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
    const group = await repository.createGroup(orgId, INPUT);
    await repository.addMember(orgId, group.id, x);
    await repository.addMember(orgId, group.id, y);
    await pendingContact(x, y);

    await repository.deleteGroup(orgId, group.id, null);

    await expect(prisma.contact.count({ where: { requestedBy: x } })).resolves.toBe(0);
  });

  it("deleteGroup keeps the pending Contact when they still share another Group", async () => {
    const orgId = await createClub();
    const [x, y] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
    const doomed = await repository.createGroup(orgId, INPUT);
    const kept = await repository.createGroup(orgId, { ...INPUT, name: "Otro" });
    for (const group of [doomed, kept]) {
      await repository.addMember(orgId, group.id, x);
      await repository.addMember(orgId, group.id, y);
    }
    await pendingContact(x, y);

    await repository.deleteGroup(orgId, doomed.id, null);

    await expect(prisma.contact.count({ where: { requestedBy: x } })).resolves.toBe(1);
  });

  it("removeMember cancels the pending Contact too, but not an accepted one", async () => {
    const orgId = await createClub();
    const [x, y, z] = [
      await createUser("athlete", orgId),
      await createUser("athlete", orgId),
      await createUser("athlete", orgId),
    ];
    const group = await repository.createGroup(orgId, INPUT);
    for (const id of [x, y, z]) await repository.addMember(orgId, group.id, id);
    await pendingContact(x, y);
    const [userA, userB] = x < z ? [x, z] : [z, x];
    await prisma.contact.create({ data: { userA, userB, requestedBy: x, status: "accepted" } });

    await repository.removeMember(orgId, group.id, x);

    await expect(prisma.contact.findMany({ select: { status: true }, where: { requestedBy: x } })).resolves.toEqual([
      { status: "accepted" },
    ]);
  });

  it("addMember refuses a blocked Athlete and leaves the Group as it was", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT);
    const athlete = await createUser("athlete", orgId);
    await prisma.user.update({ where: { id: athlete }, data: { blockedAt: new Date() } });

    await expect(repository.addMember(orgId, group.id, athlete)).rejects.toBeInstanceOf(BlockedAccountError);

    await expect(repository.listMemberIds(orgId, group.id)).resolves.toEqual([]);
  });

  it("addMember answers NotClubAthleteError (not BlockedAccountError) for a blocked outsider", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT);
    const outsider = await createUser("none");
    await prisma.user.update({ where: { id: outsider }, data: { blockedAt: new Date() } });

    await expect(repository.addMember(orgId, group.id, outsider)).rejects.toBeInstanceOf(NotClubAthleteError);
  });

  it("addMember still works for an Athlete of a club with a scheduled deletion (not a new member)", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT);
    const athlete = await createUser("athlete", orgId);
    await prisma.organization.update({ where: { id: orgId }, data: { deleteAt: new Date(Date.now() + 86_400_000) } });

    await repository.addMember(orgId, group.id, athlete);

    await expect(repository.listMemberIds(orgId, group.id)).resolves.toEqual([athlete]);
  });

  it("deleteGroup keeps the club's sessions with groupId NULL (decision 11 of #151)", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT);
    const session = await prisma.trainingSession.create({
      data: {
        orgId,
        groupId: group.id,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2030-01-01T10:00:00Z"),
      },
    });

    await repository.deleteGroup(orgId, group.id, null);

    await expect(prisma.trainingSession.findUnique({ where: { id: session.id } })).resolves.toMatchObject({
      groupId: null,
    });
  });

  it("an Admin's deleteGroup writes one audit row, and a failed deletion writes none", async () => {
    const orgId = await createClub();
    const adminId = await createUser("none");
    const group = await repository.createGroup(orgId, INPUT);

    await expect(repository.deleteGroup(orgId, group.id, adminId)).resolves.toBeUndefined();
    await expect(repository.deleteGroup(orgId, group.id, adminId)).rejects.toBeInstanceOf(GroupNotFoundError);

    await expect(
      prisma.auditLog.findMany({ where: { actorId: adminId }, select: { action: true, resource: true, resourceId: true } }),
    ).resolves.toEqual([{ action: "delete", resource: "group", resourceId: group.id }]);
  });

  it("a Manager's deleteGroup (no adminId) writes no admin audit row", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT);

    await repository.deleteGroup(orgId, group.id, null);

    await expect(prisma.auditLog.count({ where: { resource: "group", resourceId: group.id } })).resolves.toBe(0);
  });

  it("two addMember of the same Athlete at once leave one row and one AlreadyGroupMemberError", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT);

    const outcomes = await Promise.allSettled([
      repository.addMember(orgId, group.id, athlete),
      repository.addMember(orgId, group.id, athlete),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((o) => o.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason).toBeInstanceOf(AlreadyGroupMemberError);
    await expect(prisma.groupMember.count({ where: { groupId: group.id } })).resolves.toBe(1);
  });

  it("an Athlete who leaves the club cannot be added while the delete of the Group runs: no deadlock", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT);

    const outcomes = await Promise.allSettled([
      repository.deleteGroup(orgId, group.id, null),
      repository.addMember(orgId, group.id, athlete),
    ]);

    // Either order is valid; what must not happen is a deadlock (40P01) or another error
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(GroupNotFoundError);
    }
    await expect(prisma.groupMember.count({ where: { groupId: group.id } })).resolves.toBe(0);
  });
});
