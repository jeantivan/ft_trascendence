import type { PrismaClient } from "@/generated/prisma/client";
import { sweepOrphanFiles } from "@/lib/uploads/sweep-orphan-files";

// Deletes the Club Resource files that no row points to (#415) and returns how many:
// those of a purged club (the cascade only deletes rows) and those an upload or a delete
// that failed halfway left behind
export async function sweepOrphanClubResources(db: PrismaClient, uploadsDir: string, now: Date): Promise<number> {
  const findRows = () => db.clubResource.findMany({ select: { path: true } });
  return sweepOrphanFiles({ folder: "resources", label: "club resource", findRows }, uploadsDir, now);
}
