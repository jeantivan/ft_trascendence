import { AdminClubsSection } from "@/components/club/AdminClubsSection";
import { ClubDirectory } from "@/components/club/ClubDirectory";
import { CreateClubForm } from "@/components/club/CreateClubForm";
import { PendingInvitations } from "@/components/club/PendingInvitations";
import { SentRequests } from "@/components/club/SentRequests";
import { ClubHeader } from "@/components/club/ClubHeader";
import { ClubSelector } from "@/components/club/ClubSelector";
import {
  getAdminClubWorkspace,
  getCatalog,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
} from "@/lib/org/queries";
import { requireAuth } from "@/lib/permissions/require-auth";

// Admin (#222) sees every club, its Managers and club/Manager controls before checking personal
// memberships. A member (#219) sees the header of one of their clubs, picked with ?org=<id>;
// the user without a club (#218) sees invitations, requests and the directory.
export default async function ClubPage({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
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
    const { org } = await searchParams;
    const membership = myClubs.find((club) => club.orgId === org) ?? myClubs[0];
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
