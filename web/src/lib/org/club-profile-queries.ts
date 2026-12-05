import type { MembershipRole, PrismaClient } from "@/generated/prisma/client";
import { isDbId } from "@/lib/permissions/is-db-id";
import { prisma } from "@/lib/prisma";
import { addCalendarDays, clubDateOf, clubMidnightToUtc } from "@/lib/time/club-time";
import { normalizeId } from "./schemas";

export interface ClubProfileMemberItem {
  id: string;
  nick: string | null;
  image: string | null;
  role: MembershipRole;
  joinedAt: Date;
}

export interface ClubProfileStats {
  totalDistanceM: number;
  completedSessionsCount: number;
  // Mean completed sessions per week across the last 6 club weeks (not rounded)
  weeklyFrequency: number;
}

export interface ClubProfileDetail extends ClubProfileMemberItem {
  isOwnProfile: boolean;
  statsPublic: boolean;
  stats: ClubProfileStats | null;
}

/**
 * Lists the members of a club without exposing email or health metrics (#343).
 * Callers must enforce clubProfile.read before invoking.
 */
export async function listClubProfileMembers(
  orgId: string,
  db: PrismaClient = prisma,
): Promise<ClubProfileMemberItem[]> {
  // A malformed id would make Prisma throw (500); an empty list is the answer for a club that does not exist
  if (!isDbId(orgId)) {
    return [];
  }
  const normalizedOrgId = normalizeId(orgId);
  const rows = await db.membership.findMany({
    where: { orgId: normalizedOrgId },
    orderBy: [{ joinedAt: "asc" }, { user: { nick: "asc" } }],
    select: {
      role: true,
      joinedAt: true,
      user: { select: { id: true, nick: true, image: true } },
    },
  });

  return rows
    .map((row) => ({
      id: row.user.id,
      nick: row.user.nick,
      image: row.user.image,
      role: row.role,
      joinedAt: row.joinedAt,
    }))
    .sort((a, b) => (a.role === b.role ? 0 : a.role === "manager" ? -1 : 1));
}

const SIX_WEEKS_COUNT = 6;

// Window of 6 natural club weeks (Monday 00:00 -> Monday 00:00 in organization.timezone),
// ending at the end of the week that contains instant
function lastSixWeeksBounds(instant: Date, timezone: string): { start: Date; end: Date } {
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError("Invalid date");
  }
  const today = clubDateOf(instant, timezone);
  const toMonday = 1 - today.weekday;
  return {
    start: clubMidnightToUtc(addCalendarDays(today, toMonday - (SIX_WEEKS_COUNT - 1) * 7), timezone),
    end: clubMidnightToUtc(addCalendarDays(today, toMonday + 7), timezone),
  };
}

async function fetchClubProfileStats(
  orgId: string,
  targetUserId: string,
  timezone: string,
  now: Date,
  db: PrismaClient,
): Promise<ClubProfileStats> {
  let bounds: { start: Date; end: Date };
  try {
    bounds = lastSixWeeksBounds(now, timezone);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new Error(`Organization ${orgId} has an invalid timezone`, { cause: error });
    }
    throw error;
  }

  const completedInClub = {
    athleteId: targetUserId,
    completed: true,
    session: { orgId },
  } as const;

  const [distanceAgg, completedSessionsCount, recentCompletedCount] = await Promise.all([
    db.sessionLog.aggregate({
      _sum: { distanceM: true },
      where: { ...completedInClub, distanceM: { gt: 0 } },
    }),
    db.sessionLog.count({ where: completedInClub }),
    db.sessionLog.count({
      where: { ...completedInClub, performedAt: { gte: bounds.start, lt: bounds.end } },
    }),
  ]);

  return {
    totalDistanceM: distanceAgg._sum.distanceM ?? 0,
    completedSessionsCount,
    weeklyFrequency: recentCompletedCount / SIX_WEEKS_COUNT,
  };
}

/**
 * Loads a member's Club Profile inside a club (#343). Returns null if the target
 * user is not a member of orgId. Only queries SessionLog aggregates when statsPublic
 * is true; never reads RPE or Feedback. Callers must enforce clubProfile.read first.
 */
export async function getClubProfile(
  orgId: string,
  targetUserId: string,
  viewerUserId: string,
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<ClubProfileDetail | null> {
  // Malformed ids: not found, as in listClubProfileMembers (a 500 from Prisma otherwise)
  if (!isDbId(orgId) || !isDbId(targetUserId)) {
    return null;
  }
  const normalizedOrgId = normalizeId(orgId);
  const normalizedTargetId = normalizeId(targetUserId);
  const normalizedViewerId = normalizeId(viewerUserId);

  const membership = await db.membership.findUnique({
    where: { userId_orgId: { userId: normalizedTargetId, orgId: normalizedOrgId } },
    select: {
      role: true,
      joinedAt: true,
      organization: { select: { timezone: true } },
      user: { select: { id: true, nick: true, image: true, statsPublic: true } },
    },
  });

  if (!membership) {
    return null;
  }

  const stats = membership.user.statsPublic
    ? await fetchClubProfileStats(
        normalizedOrgId,
        normalizedTargetId,
        membership.organization.timezone,
        now,
        db,
      )
    : null;

  return {
    id: membership.user.id,
    nick: membership.user.nick,
    image: membership.user.image,
    role: membership.role,
    joinedAt: membership.joinedAt,
    isOwnProfile: normalizeId(membership.user.id) === normalizedViewerId,
    statsPublic: membership.user.statsPublic,
    stats,
  };
}
