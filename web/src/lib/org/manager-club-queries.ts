import { prisma } from "@/lib/prisma";
import type { MembershipRole, PrismaClient } from "@/generated/prisma/client";
import { normalizeId } from "./schemas";

export interface ClubMemberItem {
  id: string;
  email: string;
  nick: string | null;
  role: MembershipRole;
  joinedAt: Date;
}

export interface ClubPendingItem {
  requestId: string;
  userId: string;
  email: string;
  nick: string | null;
  createdAt: Date;
}

export interface ClubPendingInvitationItem {
  requestId: string;
  userId: string;
  email: string;
  createdAt: Date;
}

export interface ManagerClubData {
  members: ClubMemberItem[];
  pendingRequests: ClubPendingItem[];
  pendingInvitations: ClubPendingInvitationItem[];
}

export async function findInviteeIdByEmail(
  email: string,
  db: PrismaClient = prisma,
): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    select: { id: true },
  });
  return user?.id ?? null;
}

export async function listClubMembersAndPending(
  orgId: string,
  db: PrismaClient = prisma,
): Promise<ManagerClubData> {
  const normalizedOrgId = normalizeId(orgId);

  const [membershipRows, pendingRows] = await Promise.all([
    db.membership.findMany({
      where: { orgId: normalizedOrgId },
      orderBy: { joinedAt: "asc" },
      select: {
        role: true,
        joinedAt: true,
        user: { select: { id: true, email: true, nick: true } },
      },
    }),
    db.membershipRequest.findMany({
      where: { orgId: normalizedOrgId, status: "pending" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        kind: true,
        createdAt: true,
        user: { select: { id: true, email: true, nick: true } },
      },
    }),
  ]);

  const members: ClubMemberItem[] = membershipRows
    .map((row) => ({
      id: row.user.id,
      email: row.user.email,
      nick: row.user.nick,
      role: row.role,
      joinedAt: row.joinedAt,
    }))
    .sort((a, b) => (a.role === b.role ? 0 : a.role === "manager" ? -1 : 1));

  const pendingRequests: ClubPendingItem[] = [];
  const pendingInvitations: ClubPendingInvitationItem[] = [];

  for (const row of pendingRows) {
    if (row.kind === "request") {
      pendingRequests.push({
        requestId: row.id,
        userId: row.user.id,
        email: row.user.email,
        nick: row.user.nick,
        createdAt: row.createdAt,
      });
    } else {
      // Sent invitations omit nick: the account is not a club member yet (#221)
      pendingInvitations.push({
        requestId: row.id,
        userId: row.user.id,
        email: row.user.email,
        createdAt: row.createdAt,
      });
    }
  }

  return { members, pendingRequests, pendingInvitations };
}
