// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  PrismaGroupRepository,
} from "@/lib/org/group-repository";
import { notify, type NotifyInput } from "@/lib/notifications/notify";
import { ANY_MANAGER, BY_ANY_MANAGER, runGroupRepositoryContract } from "../support/group-repository-contract";

const PREFIX = "group-repository-";
// What the fake notify received. One repository for the whole file, so afterEach empties it
const sentNotifications: NotifyInput[] = [];
// Records the call instead of writing to notifications. null: what the real one returns when it
// sends nothing; the repository does not look at it
const repository = new PrismaGroupRepository(prisma, async (_tx, input) => {
  sentNotifications.push(input);
  return null;
});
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

async function blockUser(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { blockedAt: new Date() } });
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
  sentNotifications.length = 0;
});
afterAll(async () => {
  await prisma.$disconnect();
});

runGroupRepositoryContract("Prisma", () => ({
  repo: repository,
  createClub,
  createUser,
  blockUser,
  sent: () => sentNotifications,
}));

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
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    await repository.addMember(orgId, group.id, x, ANY_MANAGER);
    await repository.addMember(orgId, group.id, y, ANY_MANAGER);
    await pendingContact(x, y);

    await repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER);

    await expect(prisma.contact.count({ where: { requestedBy: x } })).resolves.toBe(0);
  });

  it("deleteGroup keeps the pending Contact when they still share another Group", async () => {
    const orgId = await createClub();
    const [x, y] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
    const doomed = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    const kept = await repository.createGroup(orgId, { ...INPUT, name: "Otro" }, ANY_MANAGER);
    for (const group of [doomed, kept]) {
      await repository.addMember(orgId, group.id, x, ANY_MANAGER);
      await repository.addMember(orgId, group.id, y, ANY_MANAGER);
    }
    await pendingContact(x, y);

    await repository.deleteGroup(orgId, doomed.id, BY_ANY_MANAGER);

    await expect(prisma.contact.count({ where: { requestedBy: x } })).resolves.toBe(1);
  });

  it("removeMember cancels the pending Contact too, but not an accepted one", async () => {
    const orgId = await createClub();
    const [x, y, z] = [
      await createUser("athlete", orgId),
      await createUser("athlete", orgId),
      await createUser("athlete", orgId),
    ];
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    for (const id of [x, y, z]) await repository.addMember(orgId, group.id, id, ANY_MANAGER);
    await pendingContact(x, y);
    const [userA, userB] = x < z ? [x, z] : [z, x];
    await prisma.contact.create({ data: { userA, userB, requestedBy: x, status: "accepted" } });

    await repository.removeMember(orgId, group.id, x, ANY_MANAGER);

    await expect(prisma.contact.findMany({ select: { status: true }, where: { requestedBy: x } })).resolves.toEqual([
      { status: "accepted" },
    ]);
  });

  it("addMember still works for an Athlete of a club with a scheduled deletion (not a new member)", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    const athlete = await createUser("athlete", orgId);
    await prisma.organization.update({ where: { id: orgId }, data: { deleteAt: new Date(Date.now() + 86_400_000) } });

    await repository.addMember(orgId, group.id, athlete, ANY_MANAGER);

    await expect(repository.listMemberIds(orgId, group.id)).resolves.toEqual([athlete]);
  });

  it("deleteGroup keeps a logged session with groupId NULL (decision 11 of #151, narrowed by #310)", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    const session = await prisma.trainingSession.create({
      data: {
        orgId,
        groupId: group.id,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: new Date("2030-01-01T10:00:00Z"),
      },
    });
    await prisma.sessionLog.create({
      data: { sessionId: session.id, athleteId: athlete, completed: true, performedAt: new Date("2030-01-01T11:00:00Z") },
    });

    await repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER);

    await expect(prisma.trainingSession.findUnique({ where: { id: session.id } })).resolves.toMatchObject({
      groupId: null,
    });
  });

  it("an Admin's deleteGroup writes one audit row, and a failed deletion writes none", async () => {
    const orgId = await createClub();
    const adminId = await createUser("none");
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);

    await expect(repository.deleteGroup(orgId, group.id, { kind: "admin", adminId })).resolves.toBeUndefined();
    await expect(repository.deleteGroup(orgId, group.id, { kind: "admin", adminId })).rejects.toBeInstanceOf(GroupNotFoundError);

    await expect(
      prisma.auditLog.findMany({ where: { actorId: adminId }, select: { action: true, resource: true, resourceId: true } }),
    ).resolves.toEqual([{ action: "delete", resource: "group", resourceId: group.id }]);
  });

  it("a Manager's deleteGroup writes no admin audit row", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);

    await repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER);

    await expect(prisma.auditLog.count({ where: { resource: "group", resourceId: group.id } })).resolves.toBe(0);
  });

  it("two addMember of the same Athlete at once leave one row and one AlreadyGroupMemberError", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);

    const outcomes = await Promise.allSettled([
      repository.addMember(orgId, group.id, athlete, ANY_MANAGER),
      repository.addMember(orgId, group.id, athlete, ANY_MANAGER),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((o) => o.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason).toBeInstanceOf(AlreadyGroupMemberError);
    await expect(prisma.groupMember.count({ where: { groupId: group.id } })).resolves.toBe(1);
  });

  it("an Athlete who leaves the club cannot be added while the delete of the Group runs: no deadlock", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);

    const outcomes = await Promise.allSettled([
      repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER),
      repository.addMember(orgId, group.id, athlete, ANY_MANAGER),
    ]);

    // Either order is valid; what must not happen is a deadlock (40P01) or another error
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(GroupNotFoundError);
    }
    await expect(prisma.groupMember.count({ where: { groupId: group.id } })).resolves.toBe(0);
  });

  // #310: the Group's unlogged sessions go; a logged one keeps the Athlete's history, without group
  it("deleteGroup deletes its unlogged sessions and keeps the logged one, without group", async () => {
    const orgId = await createClub();
    const athlete = await createUser("athlete", orgId);
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    const session = (scheduledAt: string) =>
      prisma.trainingSession.create({
        data: { orgId, groupId: group.id, origin: "free", sessionType: "rodaje", scheduledAt: new Date(scheduledAt) },
      });
    const unlogged = await session("2026-12-10T10:00:00.000Z");
    const logged = await session("2026-12-11T10:00:00.000Z");
    await prisma.sessionLog.create({
      data: { sessionId: logged.id, athleteId: athlete, completed: true, rpe: 6, performedAt: new Date("2026-12-11T11:00:00.000Z") },
    });

    await repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER);

    await expect(prisma.trainingSession.findUnique({ where: { id: unlogged.id } })).resolves.toBeNull();
    await expect(prisma.trainingSession.findUnique({ where: { id: logged.id } })).resolves.toMatchObject({ groupId: null });
    await expect(prisma.sessionLog.count({ where: { sessionId: logged.id, rpe: 6 } })).resolves.toBe(1);
  });

  // #310: an Event not cancelled keeps its session (Feedback needs it); a cancelled Event does not
  it("deleteGroup keeps a session with an Event not cancelled, and deletes one whose Event is cancelled", async () => {
    const orgId = await createClub();
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    const session = (scheduledAt: string) =>
      prisma.trainingSession.create({
        data: { orgId, groupId: group.id, origin: "free", sessionType: "rodaje", scheduledAt: new Date(scheduledAt) },
      });
    const withEvent = await session("2026-12-12T10:00:00.000Z");
    const cancelled = await session("2026-12-13T10:00:00.000Z");
    const event = (sessionId: string, cancelledAt: Date | null) =>
      prisma.event.create({
        data: { orgId, title: "Quedada", location: "Parque", startsAt: new Date("2026-12-20T18:00:00.000Z"), sessionId, cancelledAt },
      });
    const activeEvent = await event(withEvent.id, null);
    await event(cancelled.id, new Date("2026-12-14T09:00:00.000Z"));

    await repository.deleteGroup(orgId, group.id, BY_ANY_MANAGER);

    await expect(prisma.trainingSession.findUnique({ where: { id: withEvent.id } })).resolves.toMatchObject({ groupId: null });
    await expect(prisma.event.findUnique({ where: { id: activeEvent.id } })).resolves.toMatchObject({ sessionId: withEvent.id });
    await expect(prisma.trainingSession.findUnique({ where: { id: cancelled.id } })).resolves.toBeNull();
  });

  // What the contract cannot see: a notify that fails halfway. The real notify writes its row
  // with the tx it gets, then the failure: if the row stays, it was written outside the transaction
  it("deleteGroup whose notify fails leaves the Group, its pending Contact and no notification", async () => {
    const failingRepository = new PrismaGroupRepository(prisma, async (tx, input) => {
      await notify(tx, input);
      throw new Error("notify failed");
    });
    const orgId = await createClub();
    // Another Manager of the club, or notify would never run
    const colleague = await createUser("manager", orgId);
    const [x, y] = [await createUser("athlete", orgId), await createUser("athlete", orgId)];
    const group = await repository.createGroup(orgId, INPUT, ANY_MANAGER);
    await repository.addMember(orgId, group.id, x, ANY_MANAGER);
    await repository.addMember(orgId, group.id, y, ANY_MANAGER);
    await pendingContact(x, y);

    await expect(failingRepository.deleteGroup(orgId, group.id, BY_ANY_MANAGER)).rejects.toThrow(
      "notify failed",
    );

    await expect(repository.findGroup(orgId, group.id, null)).resolves.not.toBeNull();
    await expect(prisma.contact.count({ where: { requestedBy: x } })).resolves.toBe(1);
    await expect(prisma.notification.count({ where: { userId: colleague } })).resolves.toBe(0);
  });
});
