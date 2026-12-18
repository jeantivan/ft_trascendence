import type { PrismaClient } from "@/generated/prisma/client";
import { sweepOrphanFiles } from "./sweep-orphan-files";

// Deletes the avatar files that no Avatar row points to (#254) and returns how many
export async function sweepOrphanAvatars(db: PrismaClient, uploadsDir: string, now: Date): Promise<number> {
  const findRows = () => db.avatar.findMany({ select: { path: true } });
  return sweepOrphanFiles({ folder: "avatars", label: "avatar", findRows }, uploadsDir, now);
}
