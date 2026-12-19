// @vitest-environment node
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { sweepOrphanClubResources } from "@/lib/club-resources/sweep-orphan-club-resources";
import { prisma } from "@/lib/prisma";

const ORG_ID = "c1ab0000-0000-4000-8000-000000000415";
const NOW = new Date("2099-01-01T12:00:00Z");
const ELEVEN_MINUTES = 11 * 60 * 1000;

// The margin, the failures and the missing folder are tested with sweepOrphanAvatars:
// both call sweepOrphanFiles
describe("Integration: sweepOrphanClubResources against real Postgres (#415)", () => {
  let uploadsDir: string;

  // Writes uploadsDir/<relativePath>, last changed 11 minutes before NOW
  async function oldFile(relativePath: string): Promise<string> {
    const fullPath = path.join(uploadsDir, relativePath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, "content");
    const modified = new Date(NOW.getTime() - ELEVEN_MINUTES);
    await utimes(fullPath, modified, modified);
    return fullPath;
  }

  beforeEach(async () => {
    uploadsDir = await mkdtemp(path.join(tmpdir(), "sweep-orphan-club-resources-"));
    await prisma.organization.create({
      data: { id: ORG_ID, name: "sweep-orphan-club-resources", description: "Club de prueba", timezone: "Europe/Madrid" },
    });
  });

  afterEach(async () => {
    // Its resources go with it (onDelete: Cascade)
    await prisma.organization.deleteMany({ where: { id: ORG_ID } });
    await rm(uploadsDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("deletes the old PDF with no row, and keeps the one with a row and the avatars", async () => {
    const orphan = await oldFile("resources/orphan.pdf");
    const inUse = await oldFile("resources/in-use.pdf");
    await prisma.clubResource.create({
      data: { orgId: ORG_ID, name: "plan.pdf", sizeBytes: 7, path: "resources/in-use.pdf" },
    });
    // No Avatar row either, but avatars/ belongs to the other sweep
    const avatar = await oldFile("avatars/photo.png");

    await expect(sweepOrphanClubResources(prisma, uploadsDir, NOW)).resolves.toBe(1);

    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(inUse)).toBe(true);
    expect(existsSync(avatar)).toBe(true);
  });
});
