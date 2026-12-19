import { sweepOrphanClubResources } from "@/lib/club-resources/sweep-orphan-club-resources";
import { purgeOldAuditRows } from "@/lib/gdpr/audit";
import { purgeExpiredExports } from "@/lib/gdpr/export/purge-expired-exports";
import { purgeExpiredOrganizations } from "@/lib/org/purge-expired-organizations";
import { prisma } from "@/lib/prisma";
import { sweepOrphanAvatars } from "@/lib/uploads/sweep-orphan-avatars";
import { UPLOADS_DIR } from "@/lib/uploads/uploads-dir";
import type { Job } from "./run-jobs";

// The cleanups that run on start and every 24 hours (#224). Each one is a promise
// of the Privacy Policy: the audit_log purge, section 7; the orphan avatar sweep,
// section 8 (a deleted account takes its photo with it, #254); the club purge, section 8
// (a club the Admin deletes goes 30 days after the notice, #217), and the orphan club
// resource sweep with it (#415); the expired data exports, section 9 (the link and the ZIP
// last 7 days, #170).
// In order: the club resource sweep goes after the club purge, which deletes the rows and
// leaves their files, so those go in the same run
export const JOBS: readonly Job[] = [
  { name: "audit_log purge", run: () => purgeOldAuditRows(prisma, new Date()) },
  { name: "orphan avatar sweep", run: () => sweepOrphanAvatars(prisma, UPLOADS_DIR, new Date()) },
  { name: "organization purge", run: () => purgeExpiredOrganizations(prisma, new Date()) },
  { name: "orphan club resource sweep", run: () => sweepOrphanClubResources(prisma, UPLOADS_DIR, new Date()) },
  { name: "export purge", run: () => purgeExpiredExports(prisma, UPLOADS_DIR, new Date()) },
];
