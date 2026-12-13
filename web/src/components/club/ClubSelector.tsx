"use client";

import { useRouter } from "next/navigation";
import { FormField } from "@/components/ui/FormField";
import { Select } from "@/components/ui/Select";
import type { UserClub } from "@/lib/org/organization-repository";

// Switches between the user's clubs through ?orgId=<id>; the page validates it on the server.
// Shown only to members of more than one club (#219). path: the page that shows it ("/club",
// "/events"); no default, so a page that forgets it does not send the user to another page
export function ClubSelector({
  clubs,
  currentOrgId,
  path,
}: {
  clubs: readonly Pick<UserClub, "orgId" | "name">[];
  currentOrgId: string;
  path: string;
}) {
  const router = useRouter();
  if (clubs.length < 2) return null;

  return (
    <div className="sm:w-72">
      <FormField label="Club activo" htmlFor="club-selector">
        <Select
          id="club-selector"
          value={currentOrgId}
          options={clubs.map((club) => ({ value: club.orgId, label: club.name }))}
          onChange={(event) => router.push(`${path}?orgId=${encodeURIComponent(event.target.value)}`)}
        />
      </FormField>
    </div>
  );
}
