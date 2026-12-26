import { randomUUID } from "node:crypto";
import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  NotClubAthleteError,
  NotGroupMemberError,
  type GroupActor,
  type GroupDetail,
  type GroupRepository,
} from "@/lib/org/group-repository";
import { OrganizationNotFoundError, UserNotFoundError } from "@/lib/org/club-locks";
import { BlockedAccountError } from "@/lib/org/organization-repository";
import { normalizeId, type GroupInput } from "@/lib/org/schemas";
import type { NotifyInput } from "@/lib/notifications/notify";
import {
  CLUB_GROUP_MEMBER_ADDED,
  CLUB_GROUP_MEMBER_REMOVED,
  GROUP_CREATED,
  GROUP_DELETED,
  GROUP_MEMBER_ADDED,
  GROUP_MEMBER_REMOVED,
  GROUP_UPDATED,
} from "@/lib/notifications/catalog";

type Role = "athlete" | "manager";

interface StoredGroup extends GroupInput {
  orgId: string;
  members: Set<string>;
}

// Like the Prisma implementation, without the database: the fixture registers the clubs and users
export class InMemoryGroupRepository implements GroupRepository {
  private users = new Set<string>();
  private blocked = new Set<string>();
  private clubs = new Map<string, Map<string, Role>>();
  private groups = new Map<string, StoredGroup>();
  // The users whose pending Contacts were reviewed, in order (the Contacts only exist in the database)
  readonly contactsCancelledFor: string[] = [];
  // The audit rows an Admin's deleteGroup would write (they only exist in the database)
  readonly auditedDeletions: { adminId: string; groupId: string }[] = [];
  // The notifications it would send, in order (the real notify writes them in the database)
  readonly sent: NotifyInput[] = [];

  addClub(): string {
    const id = randomUUID();
    this.clubs.set(id, new Map());
    return id;
  }

  addUser(role: Role | null, orgId?: string): string {
    const id = randomUUID();
    this.users.add(id);
    if (role && orgId) this.clubs.get(orgId)?.set(id, role);
    return id;
  }

  blockUser(userId: string): void {
    this.blocked.add(normalizeId(userId));
  }

  private club(orgId: string): Map<string, Role> {
    const club = this.clubs.get(orgId);
    if (!club) throw new OrganizationNotFoundError();
    return club;
  }

  private group(orgId: string, groupId: string): StoredGroup {
    const group = this.groups.get(groupId);
    if (!group || group.orgId !== orgId) throw new GroupNotFoundError();
    return group;
  }

  private detail(id: string, group: StoredGroup): GroupDetail {
    return {
      id,
      orgId: group.orgId,
      name: group.name,
      level: group.level,
      objective: group.objective,
      memberCount: group.members.size,
    };
  }

  // Like notifyClubMembers with roles ["manager"]: every Manager of the club but excludeUserId, in
  // userId order
  private notifyManagers(orgId: string, excludeUserId: string | null, type: string, groupId: string): void {
    const managers: string[] = [];
    for (const [userId, role] of this.club(orgId)) {
      if (role === "manager" && userId !== excludeUserId) {
        managers.push(userId);
      }
    }
    managers.sort();
    for (const userId of managers) {
      this.sent.push({ userId, type, payload: { orgId, groupId } });
    }
  }

  async createGroup(orgId: string, input: GroupInput, actorId: string): Promise<GroupDetail> {
    orgId = normalizeId(orgId);
    this.club(orgId);
    const id = randomUUID();
    const group = { ...input, orgId, members: new Set<string>() };
    this.groups.set(id, group);
    this.notifyManagers(orgId, normalizeId(actorId), GROUP_CREATED, id);
    return this.detail(id, group);
  }

  async updateGroup(orgId: string, groupId: string, input: GroupInput, actorId: string): Promise<GroupDetail> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    this.club(orgId);
    const group = this.group(orgId, groupId);
    // Like Prisma: the same data changes nothing and tells nobody
    if (group.name === input.name && group.level === input.level && group.objective === input.objective) {
      return this.detail(groupId, group);
    }
    Object.assign(group, input);
    this.notifyManagers(orgId, normalizeId(actorId), GROUP_UPDATED, groupId);
    return this.detail(groupId, group);
  }

  async deleteGroup(orgId: string, groupId: string, actor: GroupActor): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    this.club(orgId);
    const group = this.group(orgId, groupId);
    this.groups.delete(groupId);
    this.contactsCancelledFor.push(...group.members);
    // Like Prisma: an Admin is audited and every Manager told; a Manager tells the others
    let excludeUserId: string | null = null;
    if (actor.kind === "admin") {
      this.auditedDeletions.push({ adminId: actor.adminId, groupId });
    } else {
      excludeUserId = normalizeId(actor.userId);
    }
    this.notifyManagers(orgId, excludeUserId, GROUP_DELETED, groupId);
  }

  private inClub(orgId: string): [string, StoredGroup][] {
    return [...this.groups].filter(([, group]) => group.orgId === normalizeId(orgId));
  }

  // By code point, as the database orders text (not localeCompare, which follows the locale)
  private static compare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  private sorted(entries: [string, StoredGroup][]): GroupDetail[] {
    return entries
      .map(([id, group]) => this.detail(id, group))
      .sort(
        (a, b) =>
          InMemoryGroupRepository.compare(a.name, b.name) || InMemoryGroupRepository.compare(a.id, b.id),
      );
  }

  async listGroups(orgId: string): Promise<GroupDetail[]> {
    return this.sorted(this.inClub(orgId));
  }

  async listGroupsOf(orgId: string, userId: string): Promise<GroupDetail[]> {
    return this.sorted(this.inClub(orgId).filter(([, group]) => group.members.has(normalizeId(userId))));
  }

  async findGroup(orgId: string, groupId: string, memberId: string | null): Promise<GroupDetail | null> {
    const group = this.groups.get(normalizeId(groupId));
    if (!group || group.orgId !== normalizeId(orgId)) return null;
    if (memberId && !group.members.has(normalizeId(memberId))) return null;
    return this.detail(normalizeId(groupId), group);
  }

  async listMemberIds(orgId: string, groupId: string): Promise<string[]> {
    return [...this.group(normalizeId(orgId), normalizeId(groupId)).members].sort();
  }

  // Like Prisma: the user is checked first, then the club, then the Group
  private target(orgId: string, groupId: string, userId: string) {
    if (!this.users.has(userId)) throw new UserNotFoundError();
    const club = this.club(orgId);
    return { club, group: this.group(orgId, groupId) };
  }

  async addMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    userId = normalizeId(userId);
    const { club, group } = this.target(orgId, groupId, userId);
    // Membership before isBlocked: matches Prisma anti-enumeration order
    if (club.get(userId) !== "athlete") throw new NotClubAthleteError();
    if (this.blocked.has(userId)) throw new BlockedAccountError();
    if (group.members.has(userId)) throw new AlreadyGroupMemberError();
    group.members.add(userId);
    // Like Prisma: the Athlete first, then the other Managers
    this.sent.push({ userId, type: GROUP_MEMBER_ADDED, payload: { orgId, groupId } });
    this.notifyManagers(orgId, normalizeId(actorId), CLUB_GROUP_MEMBER_ADDED, groupId);
  }

  async removeMember(orgId: string, groupId: string, userId: string, actorId: string): Promise<void> {
    orgId = normalizeId(orgId);
    groupId = normalizeId(groupId);
    userId = normalizeId(userId);
    const { group } = this.target(orgId, groupId, userId);
    if (!group.members.delete(userId)) throw new NotGroupMemberError();
    this.contactsCancelledFor.push(userId);
    this.sent.push({ userId, type: GROUP_MEMBER_REMOVED, payload: { orgId, groupId } });
    this.notifyManagers(orgId, normalizeId(actorId), CLUB_GROUP_MEMBER_REMOVED, groupId);
  }
}
