import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export interface ClubResourceItem {
  id: string;
  name: string;
  sizeBytes: number;
  createdAt: Date;
}

/**
 * The Club Resources of a club, newest first (#415). Without `path`: where the file
 * is on disk never reaches the page.
 * It does not check who asks: pages call getClubResources (org/queries.ts), which does.
 */
export async function listClubResources(orgId: string, db: PrismaClient = prisma): Promise<ClubResourceItem[]> {
  return db.clubResource.findMany({
    where: { orgId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, sizeBytes: true, createdAt: true },
  });
}
