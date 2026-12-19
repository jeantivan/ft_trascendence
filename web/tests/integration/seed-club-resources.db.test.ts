// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPdf } from "@/lib/club-resources/check-pdf";
import { prisma } from "@/lib/prisma";
import { seedClubResources } from "../../prisma/seed/club-resources";

const ORG_ID = "c1ab0000-0000-4000-8000-000000000030";

// The demo Club Resource (#415): the seed runs on every make dev
describe("Integration: seedClubResources", () => {
  let uploadsDir: string;

  beforeEach(async () => {
    uploadsDir = await mkdtemp(path.join(tmpdir(), "seed-club-resources-"));
    await prisma.organization.create({
      data: { id: ORG_ID, name: "seed-club-resources", timezone: "Europe/Madrid" },
    });
  });
  afterEach(async () => {
    // Deleting the club deletes its resources (onDelete: Cascade)
    await prisma.organization.deleteMany({ where: { id: ORG_ID } });
    await rm(uploadsDir, { recursive: true });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("leaves one PDF with its row after two runs, and writes a lost file again", async () => {
    expect(await seedClubResources(prisma, ORG_ID, uploadsDir)).toBe(1);

    const [resource] = await prisma.clubResource.findMany({ where: { orgId: ORG_ID } });
    const file = path.join(uploadsDir, resource.path);
    const bytes = await readFile(file);
    expect(checkPdf(bytes)).toEqual({ ok: true });
    expect(resource.sizeBytes).toBe(bytes.length);

    // As when the volume is new and the database is not
    await rm(file);
    await seedClubResources(prisma, ORG_ID, uploadsDir);

    expect(await prisma.clubResource.findMany({ where: { orgId: ORG_ID } })).toEqual([resource]);
    expect(await readFile(file)).toEqual(bytes);
  });
});
