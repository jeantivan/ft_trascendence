// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { listClubResources } from "@/lib/club-resources/queries";

// These tests delete rows. vitest.config.mts only runs them against a database ending in _test
const url = process.env.DATABASE_URL_TEST;

const ORG_ID = "c1ab0000-0000-4000-8000-000000000010";
const OTHER_ORG_ID = "c1ab0000-0000-4000-8000-000000000011";
const OLDEST_ID = "c1ab0000-0000-4000-8000-000000000021";
const MIDDLE_ID = "c1ab0000-0000-4000-8000-000000000022";
const NEWEST_ID = "c1ab0000-0000-4000-8000-000000000023";
const OTHER_CLUB_RESOURCE_ID = "c1ab0000-0000-4000-8000-000000000024";

describe("listClubResources (#415)", () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  async function createClub(id: string) {
    await db.organization.create({
      data: { id, name: `club-resources-queries-${id}`, description: "Club de prueba", timezone: "Europe/Madrid" },
    });
  }

  async function addResource(id: string, orgId: string, name: string, createdAt: string) {
    await db.clubResource.create({
      data: { id, orgId, name, sizeBytes: 1000, path: `resources/${id}.pdf`, createdAt: new Date(createdAt) },
    });
  }

  afterEach(async () => {
    // Deleting the clubs deletes their resources (onDelete: Cascade)
    await db.organization.deleteMany({ where: { id: { in: [ORG_ID, OTHER_ORG_ID] } } });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("lists only the resources of the club, newest first, without where they are on disk", async () => {
    await createClub(ORG_ID);
    await createClub(OTHER_ORG_ID);
    // Inserted out of order, so the list order comes from createdAt and not from the insert
    await addResource(MIDDLE_ID, ORG_ID, "middle.pdf", "2026-12-10T10:00:00.000Z");
    await addResource(NEWEST_ID, ORG_ID, "newest.pdf", "2026-12-15T10:00:00.000Z");
    await addResource(OLDEST_ID, ORG_ID, "oldest.pdf", "2026-12-01T10:00:00.000Z");
    // Newer than all of them, but from another club
    await addResource(OTHER_CLUB_RESOURCE_ID, OTHER_ORG_ID, "other-club.pdf", "2026-12-16T10:00:00.000Z");

    const resources = await listClubResources(ORG_ID, db);

    // toEqual fails on any extra field, path included
    expect(resources).toEqual([
      { id: NEWEST_ID, name: "newest.pdf", sizeBytes: 1000, createdAt: new Date("2026-12-15T10:00:00.000Z") },
      { id: MIDDLE_ID, name: "middle.pdf", sizeBytes: 1000, createdAt: new Date("2026-12-10T10:00:00.000Z") },
      { id: OLDEST_ID, name: "oldest.pdf", sizeBytes: 1000, createdAt: new Date("2026-12-01T10:00:00.000Z") },
    ]);
  });
});
