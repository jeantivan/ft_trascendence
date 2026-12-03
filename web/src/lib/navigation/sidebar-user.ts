import type { GlobalRole, MembershipRole, PrismaClient } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/permissions/current-user";
import { prisma } from "@/lib/prisma";

export type SidebarUserRole = "Admin" | "Manager" | "Athlete" | "Sin club";

export interface SidebarUser {
  nick: string;
  image: string | null;
  role: SidebarUserRole;
}

export function resolveSidebarRole(
  roleGlobal: GlobalRole,
  clubRoles: readonly MembershipRole[],
): SidebarUserRole {
  if (roleGlobal === "admin") return "Admin";
  if (clubRoles.includes("manager")) return "Manager";
  if (clubRoles.includes("athlete")) return "Athlete";
  return "Sin club";
}

export async function getSidebarUser(
  user: CurrentUser,
  db: PrismaClient = prisma,
): Promise<SidebarUser> {
  const record = await db.user.findUnique({
    where: { id: user.id },
    select: {
      image: true,
      memberships: { select: { role: true } },
    },
  });

  const clubRoles = record?.memberships.map((m) => m.role) ?? [];
  return {
    nick: user.nick.trim() || "Usuario",
    image: record?.image ?? null,
    role: resolveSidebarRole(user.roleGlobal, clubRoles),
  };
}
