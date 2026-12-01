import type { Prisma } from "@/generated/prisma/client";

// Deletes the user's pending Contacts with people they no longer share any Group with, in any
// club; accepted Contacts stay. Returns how many it deleted. Call it inside the transaction
// that removes the user from the Group or the club, after the removal (#150, #151, #154).
export function cancelPendingContactsWithoutSharedGroup(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<number> {
  return cancelPendingContactsForUsers(tx, [userId]);
}

// The same for many users at once, in a fixed number of queries (not one round per user): a
// Group of hundreds of Athletes must not make the transaction run into its timeout.
export async function cancelPendingContactsForUsers(
  tx: Prisma.TransactionClient,
  userIds: readonly string[],
): Promise<number> {
  if (userIds.length === 0) return 0;

  // Every Group any of them is still in, and everybody in those Groups
  const memberships = await tx.groupMember.findMany({
    where: { userId: { in: [...userIds] } },
    select: { groupId: true, userId: true },
  });
  const groupIds = [...new Set(memberships.map((row) => row.groupId))];
  const everyone =
    groupIds.length === 0
      ? []
      : await tx.groupMember.findMany({
          where: { groupId: { in: groupIds } },
          select: { groupId: true, userId: true },
        });
  const membersOf = new Map<string, string[]>();
  for (const { groupId, userId } of everyone) {
    let list = membersOf.get(groupId);
    if (!list) {
      list = [];
      membersOf.set(groupId, list);
    }
    list.push(userId);
  }
  // For each user: the people who still share at least one Group with them
  const groupMates = new Map<string, Set<string>>(userIds.map((id) => [id, new Set<string>()]));
  for (const { groupId, userId } of memberships) {
    for (const mate of membersOf.get(groupId) ?? []) {
      if (mate !== userId) groupMates.get(userId)?.add(mate);
    }
  }

  const pending = await tx.contact.findMany({
    where: { status: "pending", OR: [{ userA: { in: [...userIds] } }, { userB: { in: [...userIds] } }] },
    select: { userA: true, userB: true },
  });
  const doomed = pending.filter(
    ({ userA, userB }) =>
      (groupMates.has(userA) && !groupMates.get(userA)?.has(userB)) ||
      (groupMates.has(userB) && !groupMates.get(userB)?.has(userA)),
  );
  if (doomed.length === 0) return 0;

  const deleted = await tx.contact.deleteMany({ where: { status: "pending", OR: doomed } });
  return deleted.count;
}
