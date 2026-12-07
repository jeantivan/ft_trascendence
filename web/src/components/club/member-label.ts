import type { MembershipRole } from "@/generated/prisma/client";
import type { BadgeVariant } from "@/components/ui/Badge";

export const MEMBER_ROLE_BADGE: Record<MembershipRole, { label: string; variant: BadgeVariant }> = {
  manager: { label: "Manager", variant: "info" },
  athlete: { label: "Atleta", variant: "neutral" },
};

/**
 * Formats a club user label showing nick and email, or email alone when nick is unset.
 */
export function formatMemberLabel(user: { nick: string | null; email: string }): string {
  const nick = user.nick?.trim();
  return nick ? `${nick} (${user.email})` : user.email;
}

/**
 * Display name for club views where email must not be exposed (#344).
 */
export function formatRunnerNick(nick: string | null): string {
  return nick?.trim() || "Corredor del club";
}

/**
 * Builds the SSR Club Profile link keeping the active club in ?orgId= (#344).
 */
export function clubMemberProfileHref(orgId: string, userId: string): string {
  return `/club/members/${encodeURIComponent(userId)}?orgId=${encodeURIComponent(orgId)}`;
}
