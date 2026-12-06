import type { MembershipRole } from "@/generated/prisma/client";

/**
 * Sorts club members placing Managers before Athletes while keeping relative order on ties.
 */
export function compareManagersFirst(
  a: { role: MembershipRole },
  b: { role: MembershipRole },
): number {
  if (a.role === b.role) {
    return 0;
  }
  return a.role === "manager" ? -1 : 1;
}
