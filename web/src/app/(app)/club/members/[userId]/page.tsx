import { notFound } from "next/navigation";
import { ClubProfileView } from "@/components/club/ClubProfileView";
import { getMemberClubProfile } from "@/lib/org/queries";
import { firstSearchParam } from "@/lib/search-params";

/**
 * SSR Club Profile page for a single member inside an organization (#344).
 * Reads ?orgId= from searchParams and delegates authz + lookup to getMemberClubProfile.
 */
export default async function MemberClubProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ orgId?: string | string[] }>;
}) {
  const [{ userId }, { orgId: rawOrgId }] = await Promise.all([params, searchParams]);
  const orgId = firstSearchParam(rawOrgId);
  if (!orgId) {
    notFound();
  }

  const profile = await getMemberClubProfile(orgId, userId);
  return <ClubProfileView orgId={orgId} profile={profile} />;
}
