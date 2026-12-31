import { AdminClubsSection } from "@/components/club/AdminClubsSection";
import { ClubDirectory } from "@/components/club/ClubDirectory";
import { ClubGroupsManagerSection } from "@/components/club/ClubGroupsManagerSection";
import { ClubGroupsSection } from "@/components/club/ClubGroupsSection";
import { ClubHeader } from "@/components/club/ClubHeader";
import { ClubInvitationsSection } from "@/components/club/ClubInvitationsSection";
import { ClubMembersSection } from "@/components/club/ClubMembersSection";
import { ClubProfileMembersSection } from "@/components/club/ClubProfileMembersSection";
import { ClubRequestsSection } from "@/components/club/ClubRequestsSection";
import { ClubResourcesSection } from "@/components/club/ClubResourcesSection";
import { ClubSelector } from "@/components/club/ClubSelector";
import { CreateClubForm } from "@/components/club/CreateClubForm";
import { PendingInvitations } from "@/components/club/PendingInvitations";
import { SentRequests } from "@/components/club/SentRequests";
import { Button } from "@/components/ui/Button";
import {
  getAdminClubWorkspace,
  getClubGroupPeople,
  getClubGroups,
  getClubProfileMembers,
  getClubResources,
  getCatalog,
  getManagerClubData,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
} from "@/lib/org/queries";
import type { UserClub } from "@/lib/org/organization-repository";
import { requireAuth } from "@/lib/permissions/require-auth";
import { firstSearchParam } from "@/lib/search-params";

async function renderDirectoryView({
  backHref,
  memberClubIds,
}: {
  backHref?: string;
  memberClubIds?: ReadonlySet<string>;
} = {}) {
  const [clubs, { invitations, sentRequests }] = await Promise.all([getCatalog(), getMyMembershipRequests()]);
  const pending = new Map(
    [...invitations, ...sentRequests.filter((r) => r.status === "pending")].map((r) => [r.orgId, r]),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-heading text-3xl font-semibold">{backHref ? "Clubes" : "Club"}</h1>
        {backHref && (
          <Button variant="ghost" href={backHref}>
            Volver a mi club
          </Button>
        )}
      </div>
      <PendingInvitations invitations={invitations} />
      <SentRequests requests={sentRequests} />
      <ClubDirectory clubs={clubs} pending={pending} memberClubIds={memberClubIds} />
    </div>
  );
}

// Shared by the Manager and the Athlete view of a club: pick another of my clubs, or see them all
function ClubSwitcher({ myClubs, currentOrgId }: { myClubs: UserClub[]; currentOrgId: string }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <ClubSelector clubs={myClubs} currentOrgId={currentOrgId} path="/club" />
      <Button
        variant="ghost"
        href={`/club?view=directory&orgId=${encodeURIComponent(currentOrgId)}`}
        className="w-full sm:w-auto"
      >
        Ver todos los clubes
      </Button>
    </div>
  );
}

// Admin (#222) sees every club, its Managers and club/Manager controls before checking personal
// memberships. A member (#219) sees one of their clubs, picked with ?orgId=<id>, or the directory
// when ?view=directory is requested (checked before the role, so the Manager gets it too); the
// user without a club (#218) sees invitations, requests and the directory. The choice is made
// here, on the server. An ?orgId that is not one of the user's clubs (made up, empty, or the one
// they just left) falls back to the first one.
export default async function ClubPage({
  searchParams,
}: {
  searchParams: Promise<{ orgId?: string | string[]; view?: string | string[] }>;
}) {
  const user = await requireAuth();
  if (user.roleGlobal === "admin") {
    const { clubs, candidates } = await getAdminClubWorkspace();
    return (
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-headline-lg-mobile font-semibold md:text-headline-lg">
            Gestión de clubes
          </h1>
          <p className="text-body-sm text-text-secondary">
            Crea nuevos clubes y asigna o retira el rol de Manager.
          </p>
        </div>
        <CreateClubForm candidates={candidates} />
        <AdminClubsSection clubs={clubs} candidates={candidates} />
      </div>
    );
  }

  const myClubs = await getMyClubs();
  if (myClubs.length > 0) {
    const { orgId, view } = await searchParams;
    const requestedOrgId = firstSearchParam(orgId);
    const membership = myClubs.find((club) => club.orgId === requestedOrgId) ?? myClubs[0];

    if (view === "directory") {
      return renderDirectoryView({
        backHref: `/club?orgId=${encodeURIComponent(membership.orgId)}`,
        memberClubIds: new Set(myClubs.map((club) => club.orgId)),
      });
    }

    if (membership.role === "manager") {
      const [club, managerData, groups, groupPeople, resources] = await Promise.all([
        getOrganizationPage(membership.orgId),
        getManagerClubData(membership.orgId),
        getClubGroups(membership.orgId),
        getClubGroupPeople(membership.orgId),
        getClubResources(membership.orgId),
      ]);
      return (
        <div className="flex flex-col gap-6">
          <ClubSwitcher myClubs={myClubs} currentOrgId={membership.orgId} />
          <ClubHeader club={club} membership={membership} />
          <ClubRequestsSection
            key={`requests-${membership.orgId}`}
            orgId={membership.orgId}
            pendingRequests={managerData.pendingRequests}
          />
          <ClubInvitationsSection
            key={`invitations-${membership.orgId}`}
            orgId={membership.orgId}
            deletionScheduled={club.deleteAt !== null}
            pendingInvitations={managerData.pendingInvitations}
          />
          <ClubMembersSection
            key={`members-${membership.orgId}`}
            orgId={membership.orgId}
            currentUserId={user.id}
            members={managerData.members}
          />
          <ClubGroupsManagerSection
            key={`groups-${membership.orgId}`}
            orgId={membership.orgId}
            groups={groups}
            membersByGroup={groupPeople.membersByGroup}
            athletes={groupPeople.athletes}
          />
          <ClubResourcesSection
            key={`resources-${membership.orgId}`}
            orgId={membership.orgId}
            resources={resources}
            canManage
          />
        </div>
      );
    }

    const [club, groups, members, resources] = await Promise.all([
      getOrganizationPage(membership.orgId),
      getClubGroups(membership.orgId),
      getClubProfileMembers(membership.orgId),
      getClubResources(membership.orgId),
    ]);
    return (
      <div className="flex flex-col gap-6">
        <ClubSwitcher myClubs={myClubs} currentOrgId={membership.orgId} />
        <ClubHeader club={club} membership={membership} />
        <ClubGroupsSection groups={groups} />
        <ClubProfileMembersSection orgId={membership.orgId} members={members} />
        <ClubResourcesSection
          key={`resources-${membership.orgId}`}
          orgId={membership.orgId}
          resources={resources}
          canManage={false}
        />
      </div>
    );
  }

  return renderDirectoryView();
}
