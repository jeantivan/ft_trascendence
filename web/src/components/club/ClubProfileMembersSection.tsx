import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { ClubProfileMemberItem } from "@/lib/org/club-profile-queries";
import { clubMemberProfileHref, formatRunnerNick, MEMBER_ROLE_BADGE } from "./member-label";
import { formatDate } from "./request-status";

interface ClubProfileMembersSectionProps {
  orgId: string;
  members: ClubProfileMemberItem[];
}

/**
 * Athlete-facing list of club members without emails, linking to each Club Profile (#344).
 */
export function ClubProfileMembersSection({ orgId, members }: ClubProfileMembersSectionProps) {
  return (
    <Card as="section" aria-labelledby="club-profile-members-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="club-profile-members-heading" className="font-heading text-headline-sm font-semibold text-text-primary">
          Miembros del club
        </h2>
        <Badge variant="neutral">{members.length}</Badge>
      </div>

      {members.length === 0 ? (
        <EmptyState size="sm" variant="plain" title="Este club aún no tiene miembros registrados" />
      ) : (
        <ul className="flex flex-col gap-3">
          {members.map((member) => {
            const roleMeta = MEMBER_ROLE_BADGE[member.role];
            const displayName = formatRunnerNick(member.nick);
            const profileHref = clubMemberProfileHref(orgId, member.id);

            return (
              <li
                key={member.id}
                className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar image={member.image} alt="" size="md" />
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="wrap-anywhere font-medium text-text-primary">{displayName}</span>
                      <Badge variant={roleMeta.variant}>{roleMeta.label}</Badge>
                    </div>
                    <p className="text-body-sm text-text-secondary">Miembro desde el {formatDate(member.joinedAt)}</p>
                  </div>
                </div>

                <Button variant="ghost" size="sm" className="w-full sm:w-auto sm:shrink-0" href={profileHref}>
                  Ver perfil
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
