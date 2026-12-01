import { ClubDirectory } from "@/components/club/ClubDirectory";
import { ClubHeader } from "@/components/club/ClubHeader";
import { ClubSelector } from "@/components/club/ClubSelector";
import { PendingInvitations } from "@/components/club/PendingInvitations";
import { SentRequests } from "@/components/club/SentRequests";
import { Button } from "@/components/ui/Button";
import { getCatalog, getMyClubs, getMyMembershipRequests, getOrganizationPage } from "@/lib/org/queries";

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

// The member (#219) sees the header of one of their clubs, picked with ?org=<id>, or the
// directory when ?view=directory is requested; the user without a club (#218) sees the directory.
// The choice is made here, on the server. An ?org that is not one of the user's clubs (made up, or
// the one they just left) falls back to the first one.
export default async function ClubPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string | string[]; view?: string | string[] }>;
}) {
  const myClubs = await getMyClubs();
  if (myClubs.length > 0) {
    const { org, view } = await searchParams;
    const membership = myClubs.find((club) => club.orgId === org) ?? myClubs[0];
    const encodedOrg = encodeURIComponent(membership.orgId);

    if (view === "directory") {
      return renderDirectoryView({
        backHref: `/club?org=${encodedOrg}`,
        memberClubIds: new Set(myClubs.map((club) => club.orgId)),
      });
    }

    const club = await getOrganizationPage(membership.orgId);
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <ClubSelector clubs={myClubs} currentOrgId={membership.orgId} />
          <Button variant="ghost" href={`/club?view=directory&org=${encodedOrg}`}>
            Ver todos los clubes
          </Button>
        </div>
        <ClubHeader club={club} membership={membership} />
      </div>
    );
  }

  return renderDirectoryView();
}
