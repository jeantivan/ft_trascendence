import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export interface AdminClubManager {
  id: string;
  nick: string | null;
  email: string;
  blocked: boolean;
}

export interface AdminClubSummary {
  id: string;
  name: string;
  description: string | null;
  timezone: string;
  deleteAt: Date | null;
  memberCount: number;
  managers: AdminClubManager[];
}

export interface ManagerCandidate {
  id: string;
  nick: string | null;
  email: string;
}

export interface AdminClubWorkspace {
  clubs: AdminClubSummary[];
  candidates: ManagerCandidate[];
}

// Pure database reads for the Admin /club view (#222); callers enforce requireAdmin() first
export async function listAdminClubsAndCandidates(
  db: PrismaClient = prisma,
): Promise<AdminClubWorkspace> {
  const [clubs, candidates] = await Promise.all([
    db.organization.findMany({
      select: {
        id: true,
        name: true,
        description: true,
        timezone: true,
        deleteAt: true,
        _count: { select: { memberships: true } },
        memberships: {
          where: { role: "manager" },
          select: {
            user: {
              select: { id: true, nick: true, email: true, blockedAt: true },
            },
          },
          orderBy: [{ user: { nick: "asc" } }, { user: { email: "asc" } }],
        },
      },
      orderBy: { name: "asc" },
    }),
    db.user.findMany({
      where: { roleGlobal: "user", blockedAt: null },
      select: { id: true, nick: true, email: true },
      orderBy: [{ nick: "asc" }, { email: "asc" }],
    }),
  ]);

  return {
    clubs: clubs.map(({ _count, memberships, ...club }) => ({
      ...club,
      memberCount: _count.memberships,
      managers: memberships.map(({ user }) => ({
        id: user.id,
        nick: user.nick,
        email: user.email,
        blocked: user.blockedAt !== null,
      })),
    })),
    candidates,
  };
}
