import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  groupRepository,
  NotClubAthleteError,
  NotGroupMemberError,
  type GroupDetail,
  type GroupRepository,
} from "./group-repository";
import { OrganizationNotFoundError, UserNotFoundError } from "./club-locks";
import { groupInputSchema } from "./schemas";

// Defined in the repository (which also throws them); re-exported to keep this import path
export {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  NotClubAthleteError,
  NotGroupMemberError,
  OrganizationNotFoundError,
  UserNotFoundError,
};

// Who acts, as requireOrgRole(orgId, ...) gives it
export interface GroupActor {
  id: string;
  role: "manager" | "athlete" | "admin";
}

/**
 * Domain service for Groups (#151).
 * Precondition: callers (Server Actions) must check the permission first with
 * requireOrgRole(orgId, ORG_ROLES["group.read" | "group.write" | "group.delete"]) (matrix #2).
 * This service does not: it validates the input and keeps what each role may see.
 */
export class GroupService {
  constructor(private readonly repo: GroupRepository = groupRepository) {}

  // Manager only: group.write. level and objective are required here (groupInputSchema)
  async createGroup(orgId: string, input: unknown): Promise<GroupDetail> {
    return this.repo.createGroup(orgId, groupInputSchema.parse(input));
  }

  // Manager only: group.write. Sends all three fields
  async updateGroup(orgId: string, groupId: string, input: unknown): Promise<GroupDetail> {
    return this.repo.updateGroup(orgId, groupId, groupInputSchema.parse(input));
  }

  // Manager, or Admin (group.delete): pass adminId only when the actor is an Admin, for the audit row
  deleteGroup(actor: GroupActor, orgId: string, groupId: string): Promise<void> {
    return this.repo.deleteGroup(orgId, groupId, actor.role === "admin" ? actor.id : undefined);
  }

  // group.read: a Manager or an Admin sees every Group of the club, an Athlete only their own
  listGroups(actor: GroupActor, orgId: string): Promise<GroupDetail[]> {
    return actor.role === "athlete" ? this.repo.listGroupsOf(orgId, actor.id) : this.repo.listGroups(orgId);
  }

  // group.read: GroupNotFoundError also for an Athlete who is not in it, the same answer as a
  // Group that does not exist, so they cannot tell which Groups the club has
  async getGroup(actor: GroupActor, orgId: string, groupId: string): Promise<GroupDetail> {
    const group = await this.repo.findGroup(orgId, groupId);
    if (!group) throw new GroupNotFoundError();
    if (actor.role === "athlete" && !(await this.repo.listMemberIds(orgId, groupId)).includes(actor.id)) {
      throw new GroupNotFoundError();
    }
    return group;
  }

  // Manager only: group.write. The ids of the Group's Athletes
  listMemberIds(orgId: string, groupId: string): Promise<string[]> {
    return this.repo.listMemberIds(orgId, groupId);
  }

  // Manager only: group.write
  addMember(orgId: string, groupId: string, userId: string): Promise<void> {
    return this.repo.addMember(orgId, groupId, userId);
  }

  // Manager only: group.write
  removeMember(orgId: string, groupId: string, userId: string): Promise<void> {
    return this.repo.removeMember(orgId, groupId, userId);
  }
}
