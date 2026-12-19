import "server-only";
import { notFound } from "next/navigation";
import { listClubResources, type ClubResourceItem } from "@/lib/club-resources/queries";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireAdmin } from "@/lib/permissions/require-admin";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { GroupService } from "./group-service";
import {
  getClubProfile,
  listClubProfileMembers,
  type ClubProfileDetail,
  type ClubProfileMemberItem,
} from "./club-profile-queries";
import type { GroupDetail } from "./group-repository";
import { listAdminClubsAndCandidates, type AdminClubWorkspace } from "./admin-club-queries";
import type { OrganizationDetail, OrganizationSummary, UserClub, UserMembershipRequest } from "./organization-repository";
import { OrganizationNotFoundError, OrganizationService } from "./organization-service";
import {
  listClubGroupPeople,
  listClubMembersAndPending,
  type ClubGroupPeople,
  type ManagerClubData,
} from "./manager-club-queries";

// Club reads for Server Components (pages). Not a "use server" file: those exports would become
// public endpoints, and reads need none. "server-only" makes the build fail if a Client Component
// imports this module.
const organizationService = new OrganizationService();
const groupService = new GroupService();

// Any signed-in user, member of a club or not
export async function getCatalog(): Promise<OrganizationSummary[]> {
  // Outside try/catch: it redirects by throwing
  await requireAuth();
  return organizationService.listCatalog();
}

// Members of the club and the Admin. A club the user cannot see (not a member, malformed id,
// made-up id) ends in 404 inside requireOrgRole
export async function getOrganizationPage(orgId: string): Promise<OrganizationDetail> {
  // Outside try/catch: it redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["organization.read"]);

  try {
    return await organizationService.getOrganization(orgId);
  } catch (error) {
    // The club was deleted after the permission check
    if (error instanceof OrganizationNotFoundError) {
      notFound();
    }
    throw error;
  }
}

// The signed-in user's own rows. Invitations are the pending ones; sent requests keep every
// status, so the user sees how each one ended
export async function getMyMembershipRequests(): Promise<{
  invitations: UserMembershipRequest[];
  sentRequests: UserMembershipRequest[];
}> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  const rows = await organizationService.listUserRequests(user.id);
  return {
    invitations: rows.filter((r) => r.kind === "invite" && r.status === "pending"),
    sentRequests: rows.filter((r) => r.kind === "request"),
  };
}

// The signed-in user's clubs with their role, by name: the /club selector and header read them
export async function getMyClubs(): Promise<UserClub[]> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  return organizationService.listUserClubs(user.id);
}

// Whether the signed-in user is in any club: /club shows the no-club view to those who are not
export async function userHasClub(): Promise<boolean> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  return organizationService.hasClub(user.id);
}

// Members, pending join requests and pending invitations of a club. Manager only (#221).
export async function getManagerClubData(orgId: string): Promise<ManagerClubData> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["member.read"]);
  return listClubMembersAndPending(orgId);
}

// Who is in each Group and which Athletes can be added. Manager only (group.write, as the
// mutations that use it) (#220)
export async function getClubGroupPeople(orgId: string): Promise<ClubGroupPeople> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);
  return listClubGroupPeople(orgId);
}

// Admin only (#222): every club with its Managers and eligible non-blocked user candidates
export async function getAdminClubWorkspace(): Promise<AdminClubWorkspace> {
  // Outside try/catch: redirects or answers 404 by throwing
  await requireAdmin();
  return listAdminClubsAndCandidates();
}

// The Groups of a club the signed-in member can see (#220): an Athlete gets only their own, decided
// in GroupService by the role it reads in the database.
export async function getClubGroups(orgId: string): Promise<GroupDetail[]> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["group.read"]);
  return groupService.listGroups(orgId);
}

// Members of a club as seen by any member (clubProfile.read, #343): nick, photo and role, never
// the email (that is member.read, Manager only). The Admin is not a member: 403/404
export async function getClubProfileMembers(orgId: string): Promise<ClubProfileMemberItem[]> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["clubProfile.read"]);
  return listClubProfileMembers(orgId);
}

// The Club Resources (PDFs) of a club, for its Managers and Athletes (#415). The Admin is not a
// member: 403/404
export async function getClubResources(orgId: string): Promise<ClubResourceItem[]> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  await requireOrgRole(orgId, ORG_ROLES["clubResource.read"]);
  return listClubResources(orgId);
}

// The Club Profile of one member of the club (#343). A user who is not a member of that club
// answers like a club that does not exist: 404
export async function getMemberClubProfile(orgId: string, targetUserId: string): Promise<ClubProfileDetail> {
  // Outside try/catch: redirects, 404s or 403s by throwing
  const { user } = await requireOrgRole(orgId, ORG_ROLES["clubProfile.read"]);
  const profile = await getClubProfile(orgId, targetUserId, user.id);
  if (profile === null) {
    notFound();
  }
  return profile;
}
