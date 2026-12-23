// The one function the rest of the app uses in order to notify several members of a club (#443)
// Call it inside the transaction that writes the data, as notify (ADR 0001): if a send fails,
// the whole transaction rolls back.
//
// Known limit (#238): it locks nothing. Someone deleting their account at that very moment can
// deadlock with it (40P01: the deletion locks users, then organizations; a notification takes
// its user row after the club, through the foreign key), or be gone between this read and the
// INSERT (P2003). Either way nothing is left half done, and the person tries again.

import type { Prisma } from "@/generated/prisma/client";
import type { MembershipRole } from "@/generated/prisma/enums";
import type { notify } from "./notify";

export interface ClubNotification {
  orgId: string;
  // Who gets it: ["manager"], or ["manager", "athlete"] for the whole club
  roles: MembershipRole[];
  // The author, who already knows; null to exclude nobody (an Admin, who is not a member)
  excludeUserId: string | null;
  type: string;
  payload: Record<string, string>;
}

// send is the caller's notify (the real one, or the fake of its tests). One call per member, in
// userId order
export async function notifyClubMembers(
  tx: Prisma.TransactionClient,
  send: typeof notify,
  { orgId, roles, excludeUserId, type, payload }: ClubNotification,
): Promise<void> {
  const where: Prisma.MembershipWhereInput = { orgId, role: { in: roles } };
  if (excludeUserId !== null) {
    where.userId = { not: excludeUserId };
  }
  const members = await tx.membership.findMany({
    where,
    select: { userId: true },
    orderBy: { userId: "asc" },
  });
  for (const member of members) {
    await send(tx, { userId: member.userId, type, payload });
  }
}
