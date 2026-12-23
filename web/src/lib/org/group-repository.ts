import { prisma } from "@/lib/prisma";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { recordAdminAction } from "@/lib/gdpr/record-admin-action";
import {
  CLUB_GROUP_MEMBER_ADDED,
  CLUB_GROUP_MEMBER_REMOVED,
  GROUP_CREATED,
  GROUP_DELETED,
  GROUP_MEMBER_ADDED,
  GROUP_MEMBER_REMOVED,
  GROUP_UPDATED,
} from "@/lib/notifications/catalog";
import { notify as realNotify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import {
  cancelPendingContactsForUsers,
  cancelPendingContactsWithoutSharedGroup,
} from "@/lib/social/cancel-pending-contacts";
import { lockOrganization, lockUserThenClub } from "./club-locks";
import { BlockedAccountError } from "./organization-repository";
import { normalizeId, type GroupInput } from "./schemas";

// The Group does not exist in that club. The same answer for a Group of another club, so ids
// of other clubs cannot be probed
export class GroupNotFoundError extends Error {
  constructor(message = "Group not found") {
    super(message);
    this.name = "GroupNotFoundError";
  }
}

// Only an Athlete member of the club can be put in one of its Groups
export class NotClubAthleteError extends Error {
  constructor(message = "The user is not an Athlete of the club") {
    super(message);
    this.name = "NotClubAthleteError";
  }
}

export class AlreadyGroupMemberError extends Error {
  constructor(message = "The user is already in the Group") {
    super(message);
    this.name = "AlreadyGroupMemberError";
  }
}

export class NotGroupMemberError extends Error {
  constructor(message = "The user is not in the Group") {
    super(message);
    this.name = "NotGroupMemberError";
  }
}

export interface GroupDetail {
  id: string;
  orgId: string;
  name: string;
  // Null only in rows that predate the rule that asks for both (groupInputSchema)
  level: string | null;
  objective: string | null;
  memberCount: number;
}

// Who deletes a Group (group.delete), from the role the service has just checked
export type GroupActor = { kind: "manager"; userId: string } | { kind: "admin"; adminId: string };

// Who can read and write is decided by the caller (matrix #2: group.read, group.write,
// group.delete); this only keeps the data rules. Every method takes the club id too, so a
// Group id of another club reads as GroupNotFoundError.
export interface GroupRepository {
  // Manager: OrganizationNotFoundError if the club does not exist. actorId is that Manager, so the
  // other Managers are notified and not them (#443)
  createGroup(orgId: string, input: GroupInput, actorId: string): Promise<GroupDetail>;
  // Manager: GroupNotFoundError; OrganizationNotFoundError if the club does not exist. actorId as in
  // createGroup
  updateGroup(orgId: string, groupId: string, input: GroupInput, actorId: string): Promise<GroupDetail>;
  // Manager or Admin. The actor is required, never implied: an Admin gets an audit row (they need
  // not be a member), a Manager none. The Athletes' pending Contacts
  // with people they no longer share a Group with are cancelled in the same transaction (#154).
  // Sessions with a SessionLog or an active Event keep their data with groupId NULL (decision 11
  // of #151); the rest are deleted (#310).
  deleteGroup(orgId: string, groupId: string, actor: GroupActor): Promise<void>;
  // Every Group of the club (Manager, Admin), by name
  listGroups(orgId: string): Promise<GroupDetail[]>;
  // The Groups of the club the user is in (Athlete), by name
  listGroupsOf(orgId: string, userId: string): Promise<GroupDetail[]>;
  // Null when the Group does not exist in that club. memberId: only if that user is in it (an
  // Athlete reading), one query; null for no such filter (Manager, Admin)
  findGroup(orgId: string, groupId: string, memberId: string | null): Promise<GroupDetail | null>;
  // The ids of the Group's Athletes. GroupNotFoundError.
  listMemberIds(orgId: string, groupId: string): Promise<string[]>;
  // Puts an Athlete of the club in the Group (an Athlete can be in several). UserNotFoundError,
  // OrganizationNotFoundError, GroupNotFoundError, NotClubAthleteError, AlreadyGroupMemberError,
  // BlockedAccountError (as assignManager: a blocked account cannot be given new things to do).
  // actorId is the Manager who adds them, as in createGroup
  addMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void>;
  // Takes the Athlete out of the Group and cancels their pending Contacts as in deleteGroup.
  // Same errors, and NotGroupMemberError. actorId as in addMember
  removeMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void>;
}

const GROUP_SELECT = {
  id: true,
  orgId: true,
  name: true,
  level: true,
  objective: true,
  _count: { select: { members: true } },
} as const;

type GroupRow = Prisma.GroupGetPayload<{ select: typeof GROUP_SELECT }>;

function toDetail({ _count, ...group }: GroupRow): GroupDetail {
  return { ...group, memberCount: _count.members };
}

const READ_COMMITTED = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };

type Notify = typeof realNotify;

export class PrismaGroupRepository implements GroupRepository {
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly notify: Notify = realNotify,
  ) {}

  // Known limit: a club with a scheduled deletion can still create Groups. The notice period only
  // refuses new members (#217), as for assignManager, and creating a Group adds none.
  async createGroup(orgId: string, input: GroupInput, actorId: string): Promise<GroupDetail> {
    orgId = normalizeId(orgId);
    actorId = normalizeId(actorId);
    return this.db.$transaction(async (tx) => {
      // The club lock makes it fail cleanly if the club is being deleted meanwhile
      await lockOrganization(tx, orgId);
      const group = await tx.group.create({ data: { orgId, ...input }, select: GROUP_SELECT });
      // Known limit (#238): a deadlock or P2003 with an account deletion, see notifyClubMembers
      await notifyClubMembers(tx, this.notify, {
        orgId,
        roles: ["manager"],
        excludeUserId: actorId,
        type: GROUP_CREATED,
        payload: { orgId, groupId: group.id },
      });
      return toDetail(group);
    }, READ_COMMITTED);
  }

  async updateGroup(orgId: string, groupId: string, input: GroupInput, actorId: string): Promise<GroupDetail> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    actorId = normalizeId(actorId);
    return this.db.$transaction(async (tx) => {
      await lockOrganization(tx, orgId);
      // The club is part of the filter, so another club's Group is "not found"
      const current = await tx.group.findFirst({ where: { id: groupId, orgId }, select: GROUP_SELECT });
      if (!current) throw new GroupNotFoundError();
      // Saving the same data writes nothing and tells nobody (as the club's update, #444)
      if (current.name === input.name && current.level === input.level && current.objective === input.objective) {
        return toDetail(current);
      }
      // By id alone: deleteGroup takes the same club lock, so the row read above is still there
      const group = await tx.group.update({ where: { id: groupId }, data: input, select: GROUP_SELECT });
      // Known limit (#238): a deadlock or P2003 with an account deletion, see notifyClubMembers
      await notifyClubMembers(tx, this.notify, {
        orgId,
        roles: ["manager"],
        excludeUserId: actorId,
        type: GROUP_UPDATED,
        payload: { orgId, groupId },
      });
      return toDetail(group);
    }, READ_COMMITTED);
  }

  // Known limit (#238): the Athletes' user rows are not locked (ADR 0004 order is users, then club):
  // only the club is, and the Contacts are deleted by key without touching the users. An
  // Athlete deleting their account at that very moment waits for or follows this transaction.
  async deleteGroup(orgId: string, groupId: string, actor: GroupActor): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    await this.db.$transaction(async (tx) => {
      await lockOrganization(tx, orgId);
      const group = await tx.group.findFirst({
        where: { id: groupId, orgId },
        select: { members: { select: { userId: true } } },
      });
      if (!group) throw new GroupNotFoundError();
      // The ids are read before deleting: the rows go with the Group (onDelete: Cascade)
      const athleteIds = group.members.map((member) => member.userId);
      // Unlogged sessions go with the Group (#310). A session with a SessionLog (the Athletes'
      // RPE and history) or with an Event not cancelled stays, and loses its group (SetNull)
      // Known limit (#310): a customized copy (customizesSessionId) of a deleted session survives
      // when it stays (logged, with an Event, or in another Group) and only loses the link to the
      // original (SetNull). Its data is kept; the copy no longer says where it came from
      await tx.trainingSession.deleteMany({
        where: { groupId, logs: { none: {} }, events: { none: { cancelledAt: null } } },
      });
      await tx.group.delete({ where: { id: groupId } });
      // After the deletion, so the Group no longer counts as shared (#154)
      await cancelPendingContactsForUsers(tx, athleteIds);
      // An Admin is audited and is no member, so every Manager is told; a Manager tells the others
      let excludeUserId: string | null = null;
      if (actor.kind === "admin") {
        await recordAdminAction(tx, {
          adminId: actor.adminId,
          action: "delete",
          resource: "group",
          resourceId: groupId,
        });
      } else {
        excludeUserId = normalizeId(actor.userId);
      }
      // Known limit (#238): a deadlock or P2003 with an account deletion, see notifyClubMembers
      await notifyClubMembers(tx, this.notify, {
        orgId,
        roles: ["manager"],
        excludeUserId,
        type: GROUP_DELETED,
        payload: { orgId, groupId },
      });
    }, READ_COMMITTED);
  }

  async listGroups(orgId: string): Promise<GroupDetail[]> {
    const groups = await this.db.group.findMany({
      where: { orgId: normalizeId(orgId) },
      select: GROUP_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return groups.map(toDetail);
  }

  async listGroupsOf(orgId: string, userId: string): Promise<GroupDetail[]> {
    const groups = await this.db.group.findMany({
      where: { orgId: normalizeId(orgId), members: { some: { userId: normalizeId(userId) } } },
      select: GROUP_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return groups.map(toDetail);
  }

  async findGroup(orgId: string, groupId: string, memberId: string | null): Promise<GroupDetail | null> {
    const group = await this.db.group.findFirst({
      where: {
        id: normalizeId(groupId),
        orgId: normalizeId(orgId),
        ...(memberId && { members: { some: { userId: normalizeId(memberId) } } }),
      },
      select: GROUP_SELECT,
    });
    return group && toDetail(group);
  }

  async listMemberIds(orgId: string, groupId: string): Promise<string[]> {
    const group = await this.db.group.findFirst({
      where: { id: normalizeId(groupId), orgId: normalizeId(orgId) },
      select: { members: { select: { userId: true }, orderBy: { userId: "asc" } } },
    });
    if (!group) throw new GroupNotFoundError();
    return group.members.map((member) => member.userId);
  }

  async addMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    userId = normalizeId(userId);
    actorId = normalizeId(actorId);
    await this.db.$transaction(async (tx) => {
      // The Athlete's row, then the club: the order of ADR 0004. The club lock also makes two
      // adds of the same pair wait for each other, so the second one finds the first
      const { isBlocked } = await lockUserThenClub(tx, orgId, userId);
      const group = await tx.group.findFirst({ where: { id: groupId, orgId }, select: { id: true } });
      if (!group) throw new GroupNotFoundError();
      // Membership before isBlocked: a Manager must not learn whether an outsider account is blocked.
      // A scheduled deletion of the club does not stop this: the Athlete is already a member,
      // and only new members are refused in the notice period (#217)
      const membership = await tx.membership.findUnique({
        where: { userId_orgId: { userId, orgId } },
        select: { role: true },
      });
      if (membership?.role !== "athlete") throw new NotClubAthleteError();
      if (isBlocked) throw new BlockedAccountError();
      const already = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId } },
        select: { userId: true },
      });
      if (already) throw new AlreadyGroupMemberError();
      await tx.groupMember.create({ data: { groupId, userId } });
      // After every check that throws, so a repeated add tells nobody. The Athlete and the other
      // Managers get different texts. Known limit (#238): see notifyClubMembers
      const payload = { orgId, groupId };
      await this.notify(tx, { userId, type: GROUP_MEMBER_ADDED, payload });
      await notifyClubMembers(tx, this.notify, {
        orgId,
        roles: ["manager"],
        excludeUserId: actorId,
        type: CLUB_GROUP_MEMBER_ADDED,
        payload,
      });
    }, READ_COMMITTED);
  }

  async removeMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    userId = normalizeId(userId);
    actorId = normalizeId(actorId);
    await this.db.$transaction(async (tx) => {
      await lockUserThenClub(tx, orgId, userId);
      const group = await tx.group.findFirst({ where: { id: groupId, orgId }, select: { id: true } });
      if (!group) throw new GroupNotFoundError();
      const { count } = await tx.groupMember.deleteMany({ where: { groupId, userId } });
      if (count === 0) throw new NotGroupMemberError();
      await cancelPendingContactsWithoutSharedGroup(tx, userId);
      // As in addMember: after the checks, the Athlete and the other Managers with their own texts.
      // Known limit (#238): see notifyClubMembers
      const payload = { orgId, groupId };
      await this.notify(tx, { userId, type: GROUP_MEMBER_REMOVED, payload });
      await notifyClubMembers(tx, this.notify, {
        orgId,
        roles: ["manager"],
        excludeUserId: actorId,
        type: CLUB_GROUP_MEMBER_REMOVED,
        payload,
      });
    }, READ_COMMITTED);
  }
}

export const groupRepository: GroupRepository = new PrismaGroupRepository();
