// Row locks shared by the club flows. ADR 0004: users first, then organizations, so two
// flows never wait on each other in crossed order (40P01).
import type { Prisma } from "@/generated/prisma/client";

export class OrganizationNotFoundError extends Error {
  constructor(message = "Organization not found") {
    super(message);
    this.name = "OrganizationNotFoundError";
  }
}

export class UserNotFoundError extends Error {
  constructor(message = "The user does not exist") {
    super(message);
    this.name = "UserNotFoundError";
  }
}

export async function lockOrganization(
  tx: Prisma.TransactionClient,
  orgId: string,
): Promise<{ id: string; name: string; delete_at: Date | null }> {
  const clubs = await tx.$queryRaw<{ id: string; name: string; delete_at: Date | null }[]>`
    SELECT id, name, delete_at FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;
  if (clubs.length === 0) throw new OrganizationNotFoundError();
  return clubs[0];
}

// Locks a single target user, then the club (used by group membership changes; Manager role
// changes use lockTargetAndManagersThenClub in organization-repository.ts): the order account deletion uses
// (delete-account.ts), so the two cannot wait on each other. Whatever is read about the
// membership or the other Managers must be read after this, in a new statement.
// The user row is taken FOR NO KEY UPDATE, not FOR UPDATE: deleting the last Manager of a club
// notifies every Admin, and the notification's foreign key needs a KEY SHARE lock on the Admin's
// row. With FOR UPDATE, an Admin being assigned here (rejected only after its row is locked: row held, waiting for the club the deletion
// already holds) and that deletion would wait for each other (40P01). FOR NO KEY UPDATE does not
// conflict with KEY SHARE, and still conflicts with the FOR UPDATE of the user's own deletion.
// Returns whether the user is an Admin account and whether it is blocked, read under the lock.
export async function lockUserThenClub(
  tx: Prisma.TransactionClient,
  orgId: string,
  userId: string,
): Promise<{ isAdmin: boolean; isBlocked: boolean; clubDeleteAt: Date | null }> {
  const users = await tx.$queryRaw<{ is_admin: boolean; is_blocked: boolean }[]>`
    SELECT role_global = 'admin' AS is_admin, blocked_at IS NOT NULL AS is_blocked
    FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
  if (users.length === 0) throw new UserNotFoundError();
  const club = await lockOrganization(tx, orgId);
  return { isAdmin: users[0].is_admin, isBlocked: users[0].is_blocked, clubDeleteAt: club.delete_at };
}

