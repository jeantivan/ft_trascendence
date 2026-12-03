import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { GroupDetail } from "./group-repository";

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
  groups: GroupDetail[];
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
        groups: {
          select: {
            id: true,
            orgId: true,
            name: true,
            level: true,
            objective: true,
            _count: { select: { members: true } },
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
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
    clubs: clubs.map(({ _count, memberships, groups, ...club }) => ({
      ...club,
      memberCount: _count.memberships,
      managers: memberships.map(({ user }) => ({
        id: user.id,
        nick: user.nick,
        email: user.email,
        blocked: user.blockedAt !== null,
      })),
      groups: groups.map(({ _count: groupCount, ...group }) => ({
        ...group,
        memberCount: groupCount.members,
      })),
    })),
    candidates,
  };
}
