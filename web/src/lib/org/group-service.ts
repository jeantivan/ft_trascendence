import {
  AlreadyGroupMemberError,
  GroupNotFoundError,
  groupRepository,
  NotClubAthleteError,
  NotGroupMemberError,
  type GroupActor,
  type GroupDetail,
  type GroupRepository,
} from "./group-repository";
import { OrganizationNotFoundError, UserNotFoundError } from "./club-locks";
import { BlockedAccountError } from "./organization-repository";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { getOrgRole, type OrgRole, type OrgRoleCheck } from "@/lib/permissions/org-role";
import { groupInputSchema } from "./schemas";

// Defined in the repository (which also throws them); re-exported to keep this import path
export {
  AlreadyGroupMemberError,
  BlockedAccountError,
  GroupNotFoundError,
  NotClubAthleteError,
  NotGroupMemberError,
  OrganizationNotFoundError,
  UserNotFoundError,
};

// The caller has no right to do this in that club, read in the database just now (the session may
// have changed since the Action checked it). Reasons as OrgRoleResult: not-member is a 404,
// wrong-role a 403.
export class GroupAccessDeniedError extends Error {
  constructor(readonly reason: "no-session" | "blocked" | "not-member" | "wrong-role") {
    super(`Group access denied: ${reason}`);
    this.name = "GroupAccessDeniedError";
  }
}

/**
 * Domain service for Groups (#151).
 * Every method checks the session user's membership and current role in the database against its
 * row of the matrix (#2) before touching anything, then validates the input and keeps what each
 * role may see. The Server Actions check it too (requireOrgRole) to answer 403/404 before calling.
 */
export class GroupService {
  constructor(
    private readonly repo: GroupRepository = groupRepository,
    private readonly checkRole: OrgRoleCheck = getOrgRole,
  ) {}

  private async authorize(orgId: string, roles: readonly OrgRole[]): Promise<{ userId: string; role: OrgRole }> {
    const result = await this.checkRole(orgId, roles);
    if (!result.ok) throw new GroupAccessDeniedError(result.reason);
    return { userId: result.user.id, role: result.role };
  }

  // Manager only: group.write. level and objective are required here (groupInputSchema)
  async createGroup(orgId: string, input: unknown): Promise<GroupDetail> {
    const { userId } = await this.authorize(orgId, ORG_ROLES["group.write"]);
    return this.repo.createGroup(orgId, groupInputSchema.parse(input), userId);
  }

  // Manager only: group.write. Sends all three fields
  async updateGroup(orgId: string, groupId: string, input: unknown): Promise<GroupDetail> {
    const { userId } = await this.authorize(orgId, ORG_ROLES["group.write"]);
    return this.repo.updateGroup(orgId, groupId, groupInputSchema.parse(input), userId);
  }

  // Manager, or Admin (group.delete). The audit row is written for an Admin only: the id comes from
  // the role just verified, so a caller cannot leave it out
  async deleteGroup(orgId: string, groupId: string): Promise<void> {
    const { userId, role } = await this.authorize(orgId, ORG_ROLES["group.delete"]);
    const actor: GroupActor = role === "admin" ? { kind: "admin", adminId: userId } : { kind: "manager", userId };
    return this.repo.deleteGroup(orgId, groupId, actor);
  }

  // group.read: a Manager or an Admin sees every Group of the club, an Athlete only their own
  async listGroups(orgId: string): Promise<GroupDetail[]> {
    const { userId, role } = await this.authorize(orgId, ORG_ROLES["group.read"]);
    return role === "athlete" ? this.repo.listGroupsOf(orgId, userId) : this.repo.listGroups(orgId);
  }

  // group.read: GroupNotFoundError also for an Athlete who is not in it, the same answer as a
  // Group that does not exist, so they cannot tell which Groups the club has
  async getGroup(orgId: string, groupId: string): Promise<GroupDetail> {
    const { userId, role } = await this.authorize(orgId, ORG_ROLES["group.read"]);
    const group = await this.repo.findGroup(orgId, groupId, role === "athlete" ? userId : null);
    if (!group) throw new GroupNotFoundError();
    return group;
  }

  // Manager only: group.write. The ids of the Group's Athletes
  async listMemberIds(orgId: string, groupId: string): Promise<string[]> {
    await this.authorize(orgId, ORG_ROLES["group.write"]);
    return this.repo.listMemberIds(orgId, groupId);
  }

  // Manager only: group.write
  async addMember(orgId: string, groupId: string, userId: string): Promise<void> {
    // userId is the Athlete; the Manager calling is the author
    const { userId: actorId } = await this.authorize(orgId, ORG_ROLES["group.write"]);
    return this.repo.addMember(orgId, groupId, userId, actorId);
  }

  // Manager only: group.write
  async removeMember(orgId: string, groupId: string, userId: string): Promise<void> {
    // As in addMember: userId is the Athlete
    const { userId: actorId } = await this.authorize(orgId, ORG_ROLES["group.write"]);
    return this.repo.removeMember(orgId, groupId, userId, actorId);
  }
}
