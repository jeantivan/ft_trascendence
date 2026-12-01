import { prisma } from "@/lib/prisma";
import type { PrismaClient } from "@/generated/prisma/client";
import { STUCK_PENDING_MS } from "@/lib/gdpr/export/request-export";

export type ExportStatus = {
  status: "pending" | "ready" | "failed";
  expiresAt: Date | null;
};

export type ActiveExport = {
  id: string;
  status: "pending" | "ready";
  expiresAt: Date | null;
};

// The status of one export, only if it belongs to userId
export async function getExportStatus(
  userId: string,
  exportId: string,
  db: PrismaClient = prisma,
): Promise<ExportStatus | null> {
  return db.dataExport.findFirst({
    where: { id: exportId, userId },
    select: { status: true, expiresAt: true },
  });
}

// Active = pending within STUCK_PENDING_MS, or ready and not expired (same rule as requestExport)
export async function getActiveExport(
  userId: string,
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<ActiveExport | null> {
  const row = await db.dataExport.findFirst({
    where: {
      userId,
      OR: [
        { status: "pending", createdAt: { gte: new Date(now.getTime() - STUCK_PENDING_MS) } },
        { status: "ready", expiresAt: { gt: now } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, expiresAt: true },
  });
  if (!row || row.status === "failed") return null;
  return { id: row.id, status: row.status, expiresAt: row.expiresAt };
}
