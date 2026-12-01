import { ClubDirectory } from "@/components/club/ClubDirectory";
import { ClubHeader } from "@/components/club/ClubHeader";
import { ClubInvitationsSection } from "@/components/club/ClubInvitationsSection";
import { ClubMembersSection } from "@/components/club/ClubMembersSection";
import { ClubRequestsSection } from "@/components/club/ClubRequestsSection";
import { ClubSelector } from "@/components/club/ClubSelector";
import { PendingInvitations } from "@/components/club/PendingInvitations";
import { SentRequests } from "@/components/club/SentRequests";
import {
  getCatalog,
  getManagerClubData,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
} from "@/lib/org/queries";
import { requireAuth } from "@/lib/permissions/require-auth";

// The member (#219) sees the header of one of their clubs, picked with ?org=<id>; the user without
// a club (#218) sees the invitations they received, the requests they sent and the directory.
// The choice is made here, on the server. An ?org that is not one of the user's clubs (made up, or
// the one they just left) falls back to the first one
export default async function ClubPage({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
  const myClubs = await getMyClubs();
  if (myClubs.length > 0) {
    const { org } = await searchParams;
    const membership = myClubs.find((club) => club.orgId === org) ?? myClubs[0];
    if (membership.role === "manager") {
      const [club, managerData, user] = await Promise.all([
        getOrganizationPage(membership.orgId),
        getManagerClubData(membership.orgId),
        requireAuth(),
      ]);
      return (
        <div className="flex flex-col gap-6">
          <ClubSelector clubs={myClubs} currentOrgId={membership.orgId} />
          <ClubHeader club={club} membership={membership} />
          <ClubRequestsSection orgId={membership.orgId} pendingRequests={managerData.pendingRequests} />
          <ClubInvitationsSection
            orgId={membership.orgId}
            deletionScheduled={club.deleteAt !== null}
            pendingInvitations={managerData.pendingInvitations}
          />
          <ClubMembersSection
            orgId={membership.orgId}
            currentUserId={user.id}
            members={managerData.members}
          />
        </div>
      );
    }

    const club = await getOrganizationPage(membership.orgId);
    return (
      <div className="flex flex-col gap-6">
        <ClubSelector clubs={myClubs} currentOrgId={membership.orgId} />
        <ClubHeader club={club} membership={membership} />
      </div>
    );
  }

  const [clubs, { invitations, sentRequests }] = await Promise.all([getCatalog(), getMyMembershipRequests()]);
  const pending = new Map(
    [...invitations, ...sentRequests.filter((r) => r.status === "pending")].map((r) => [r.orgId, r]),
  );

  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-heading text-3xl font-semibold">Club</h1>
      <PendingInvitations invitations={invitations} />
      <SentRequests requests={sentRequests} />
      <ClubDirectory clubs={clubs} pending={pending} />
    </div>
  );
}
