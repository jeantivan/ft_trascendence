// Demo scenarios for manual testing (#395): no-club user, pending invitations
// and requests, blocked account, second club and a ready DataExport.
// Direct Prisma writes (no notifications, no audit log). Safe to run twice:
// writes use upsert with update: {}, except updateMany to backfill an empty
// passwordHash or renew the demo DataExport if its 7-day window elapsed.
import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import type {
  MembershipRequestKind,
  MembershipRole,
  PrismaClient,
} from "../../src/generated/prisma/client";
import { exportZipPath } from "../../src/lib/gdpr/export/export-zip-path";
import { writeExportZip } from "../../src/lib/gdpr/export/write-export-zip";
import { UPLOADS_DIR } from "../../src/lib/uploads/uploads-dir";
import {
  BLOCKED_USER_ID,
  CLUB_2_ATHLETE_ID,
  CLUB_2_ID,
  CLUB_2_MANAGER_ID,
  CLUB_ID,
  DEMO_DATA_EXPORT_ID,
  DEMO_DATA_EXPORT_TOKEN,
  INVITATION_BY_MANAGER_ID,
  INVITATION_TO_USER_ID,
  INVITED_USER_ID,
  MANAGER_ID,
  NO_CLUB_USER_ID,
  REQUEST_FROM_USER_ID,
  REQUESTING_USER_ID,
  REVOKABLE_INVITEE_USER_ID,
} from "./ids";

export type DemoScenariosResult = {
  users: number;
  clubs: number;
  memberships: number;
  membershipRequests: number;
  dataExports: number;
};

const EXPORT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// passwordHash: the demo users' one, already computed by seed.ts. Returns the
// counts for the seed's counts line
export async function seedDemoScenarios(
  db: PrismaClient,
  passwordHash: string,
  now: Date,
): Promise<DemoScenariosResult> {
  const extraUsers: { id: string; email: string; nick: string; blockedAt?: Date }[] = [
    { id: NO_CLUB_USER_ID, email: "noclub@demo.local", nick: "SinClub" },
    { id: INVITED_USER_ID, email: "invited@demo.local", nick: "Invitado" },
    { id: REQUESTING_USER_ID, email: "requesting@demo.local", nick: "Solicitante" },
    { id: REVOKABLE_INVITEE_USER_ID, email: "revokable@demo.local", nick: "Revocable" },
    { id: BLOCKED_USER_ID, email: "blocked@demo.local", nick: "Bloqueado", blockedAt: now },
    { id: CLUB_2_MANAGER_ID, email: "manager2@demo.local", nick: "ManagerDos" },
    { id: CLUB_2_ATHLETE_ID, email: "athlete4@demo.local", nick: "Cuatro" },
  ];

  for (const user of extraUsers) {
    await db.user.upsert({
      where: { id: user.id },
      update: {},
      create: { ...user, roleGlobal: "user", passwordHash },
    });
  }
  await db.user.updateMany({
    where: { id: { in: extraUsers.map((u) => u.id) }, passwordHash: null },
    data: { passwordHash },
  });

  await db.organization.upsert({
    where: { id: CLUB_2_ID },
    update: {},
    create: {
      id: CLUB_2_ID,
      name: "Club Dos",
      description: "Segundo club de prueba para aislamiento multi-club",
      timezone: "Europe/Madrid",
    },
  });

  const club2Members: { userId: string; role: MembershipRole }[] = [
    { userId: CLUB_2_MANAGER_ID, role: "manager" },
    { userId: CLUB_2_ATHLETE_ID, role: "athlete" },
  ];
  for (const member of club2Members) {
    await db.membership.upsert({
      where: { userId_orgId: { userId: member.userId, orgId: CLUB_2_ID } },
      update: {},
      create: { userId: member.userId, orgId: CLUB_2_ID, role: member.role },
    });
  }

  const requests: { id: string; userId: string; kind: MembershipRequestKind; createdBy: string }[] = [
    { id: INVITATION_TO_USER_ID, userId: INVITED_USER_ID, kind: "invite", createdBy: MANAGER_ID },
    { id: REQUEST_FROM_USER_ID, userId: REQUESTING_USER_ID, kind: "request", createdBy: REQUESTING_USER_ID },
    { id: INVITATION_BY_MANAGER_ID, userId: REVOKABLE_INVITEE_USER_ID, kind: "invite", createdBy: MANAGER_ID },
  ];
  for (const req of requests) {
    await db.membershipRequest.upsert({
      where: { id: req.id },
      update: {},
      create: {
        id: req.id,
        orgId: CLUB_ID,
        userId: req.userId,
        kind: req.kind,
        status: "pending",
        createdBy: req.createdBy,
      },
    });
  }

  const exportRelativePath = exportZipPath(DEMO_DATA_EXPORT_ID);
  const exportDiskPath = path.join(UPLOADS_DIR, exportRelativePath);
  const zipExists = await access(exportDiskPath).then(
    () => true,
    () => false,
  );
  if (!zipExists) {
    await writeExportZip(
      [
        { name: "README.txt", content: "Demo GDPR export for manual testing (#395).\n" },
        {
          name: "data.json",
          content: JSON.stringify({ note: "demo export", userId: CLUB_2_ATHLETE_ID }, null, 2),
        },
      ],
      exportDiskPath,
    );
  }

  const tokenHash = createHash("sha256").update(DEMO_DATA_EXPORT_TOKEN).digest("hex");
  const expiresAt = new Date(now.getTime() + EXPORT_TTL_MS);
  await db.dataExport.upsert({
    where: { id: DEMO_DATA_EXPORT_ID },
    update: {},
    create: {
      id: DEMO_DATA_EXPORT_ID,
      userId: CLUB_2_ATHLETE_ID,
      status: "ready",
      tokenHash,
      path: exportRelativePath,
      expiresAt,
      deliveredAt: now,
    },
  });
  // Keep the demo export downloadable even if more than 7 days pass between runs
  await db.dataExport.updateMany({
    where: { id: DEMO_DATA_EXPORT_ID, expiresAt: { lte: now } },
    data: { status: "ready", tokenHash, path: exportRelativePath, expiresAt, deliveredAt: now },
  });

  return {
    users: extraUsers.length,
    clubs: 1,
    memberships: club2Members.length,
    membershipRequests: requests.length,
    dataExports: 1,
  };
}
