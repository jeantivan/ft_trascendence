// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAccountPage from "@/app/(app)/admin/accounts/[id]/page";
import AdminAccountsPage from "@/app/(app)/admin/accounts/page";
import ClubPage from "@/app/(app)/club/page";
import MemberClubProfilePage from "@/app/(app)/club/members/[userId]/page";
import SettingsPage from "@/app/(app)/settings/page";
import TrainingPage from "@/app/(app)/training/page";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the pages of Phase 2 (#367, matrix #2): each page function is called
// with the real guards, queries and database; only the session is faked. A page returns a React
// element tree whose props carry the data it hands to its components, so what the page lets
// out is what that tree holds. redirect(), notFound() and forbidden() throw to leave the page.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);
// The queries import "server-only", which throws outside a Next.js server build
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new Error(`redirect ${url}`);
  },
  notFound: (): never => {
    throw new Error("404");
  },
  forbidden: (): never => {
    throw new Error("403");
  },
}));

const PREFIX = "permissions-pages-";
const SIGNED_OUT = "redirect /auth/signed-out";
const BLOCKED = "redirect /auth/signed-out?reason=blocked";
const MISSING_ID = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";
const SECRET_HASH = "SECRET-HASH-MUST-NOT-LEAVE";
// Marker metrics of the logged session. They are matched as whole numbers: a bare "98765" also
// appears inside a random UUID now and then, and that made the battery fail by chance. A UUID
// group is never delimited by non-hex characters on both sides, so this cannot match one.
const DISTANCE_M = 98765;
const DURATION_S = 43210;
const METRIC_MARKER = new RegExp(`(?<![0-9a-f])(?:${DISTANCE_M}|${DURATION_S})(?![0-9a-f])`);

let world: PermissionWorld;

beforeEach(async () => {
  world = await createWorld(PREFIX);
});
afterEach(async () => {
  await destroyWorld(PREFIX);
});
afterAll(async () => {
  await prisma.$disconnect();
});

const email = (name: string) => `${PREFIX}${name}@example.com`;
const search = <T extends object>(value: T = {} as T) => Promise.resolve(value);

// What the page returns, as text: the props of every element, with the functions dropped
async function dataOf(page: () => Promise<unknown>): Promise<string> {
  const element = await page();
  return JSON.stringify(element, (key, value) =>
    key.startsWith("_") || key === "$$typeof" || typeof value === "function" ? undefined : value,
  );
}

async function thrownBy(page: () => Promise<unknown>): Promise<string> {
  try {
    await page();
    return "nothing thrown";
  } catch (error) {
    return (error as Error).message;
  }
}

// An Athlete's finished free session in club A, with RPE and distances nobody else may read
async function loggedSession(athleteId: string) {
  const session = await prisma.trainingSession.create({
    data: {
      orgId: world.clubA.id,
      origin: "free",
      sessionType: "rodaje",
      scheduledAt: new Date("2026-12-01T08:00:00Z"),
      athleteId,
    },
  });
  await prisma.sessionLog.create({
    data: {
      sessionId: session.id,
      athleteId,
      completed: true,
      rpe: 8,
      distanceM: DISTANCE_M,
      durationS: DURATION_S,
      performedAt: new Date("2026-12-01T09:00:00Z"),
    },
  });
  return session.id;
}

type PageCall = [string, () => Promise<unknown>];
const SIGNED_IN_PAGES: PageCall[] = [
  ["/club", () => ClubPage({ searchParams: search() })],
  ["/club/members/[userId]", () => MemberClubProfilePage({ params: Promise.resolve({ userId: MISSING_ID }), searchParams: search({ orgId: MISSING_ID }) })],
  ["/training", () => TrainingPage({ searchParams: search() })],
  ["/settings", () => SettingsPage({ searchParams: search() })],
  ["/admin/accounts", () => AdminAccountsPage({ searchParams: search() })],
  ["/admin/accounts/[id]", () => AdminAccountPage({ params: Promise.resolve({ id: MISSING_ID }) })],
];

describe("Permissions: pages need a live account", () => {
  it.each(SIGNED_IN_PAGES)("%s sends nobody to sign in", async (_name, page) => {
    signInAs(null);

    expect(await thrownBy(page)).toBe(SIGNED_OUT);
  });

  it.each(SIGNED_IN_PAGES)("%s refuses a blocked account", async (_name, page) => {
    signInAs(world.blockedAthleteA);

    expect(await thrownBy(page)).toBe(BLOCKED);
  });
});

describe("Permissions: /admin/accounts is the Admin's alone", () => {
  const nonAdmins: Array<[string, () => { id: string }]> = [
    ["a Manager", () => world.managerA],
    ["an Athlete", () => world.athleteA],
    ["a user with no club", () => world.loner],
  ];

  it.each(nonAdmins)("answers 404 to %s, on the list and on one account", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => AdminAccountsPage({ searchParams: search() }))).toBe("404");
    expect(
      await thrownBy(() => AdminAccountPage({ params: Promise.resolve({ id: world.athleteA.id }) })),
    ).toBe("404");
  });

  it("lists the accounts to the Admin without any secret", async () => {
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { passwordHash: SECRET_HASH } });
    signInAs(world.admin);

    const data = await dataOf(() => AdminAccountsPage({ searchParams: search() }));

    expect(data).toContain(email("athlete-a"));
    expect(data).not.toContain(SECRET_HASH);
    expect(data).not.toMatch(/passwordHash|totpSecret/);
  });

  it("shows one account to the Admin with no RPE and no secret", async () => {
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { passwordHash: SECRET_HASH } });
    await loggedSession(world.athleteA.id);
    signInAs(world.admin);

    const data = await dataOf(() => AdminAccountPage({ params: Promise.resolve({ id: world.athleteA.id }) }));

    expect(data).toContain(email("athlete-a"));
    expect(data).not.toContain(SECRET_HASH);
    expect(data).not.toMatch(/"rpe"|passwordHash|totpSecret/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("answers 404 for an account that does not exist, even to the Admin", async () => {
    signInAs(world.admin);

    expect(await thrownBy(() => AdminAccountPage({ params: Promise.resolve({ id: MISSING_ID }) }))).toBe("404");
    expect(await thrownBy(() => AdminAccountPage({ params: Promise.resolve({ id: "not-an-id" }) }))).toBe("404");
  });

  it("an Admin who loses the role is refused on the next request", async () => {
    signInAs(world.admin);
    expect(await thrownBy(() => AdminAccountsPage({ searchParams: search() }))).toBe("nothing thrown");

    await prisma.user.update({ where: { id: world.admin.id }, data: { roleGlobal: "user" } });

    expect(await thrownBy(() => AdminAccountsPage({ searchParams: search() }))).toBe("404");
  });
});

describe("Permissions: /settings shows only the session user", () => {
  it("shows the user's own profile, without the hash and without anyone else's data", async () => {
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { passwordHash: SECRET_HASH } });
    const others = await prisma.dataExport.create({ data: { userId: world.otherAthleteA.id } });
    signInAs(world.athleteA);

    const data = await dataOf(() => SettingsPage({ searchParams: search() }));

    expect(data).toContain(email("athlete-a"));
    expect(data).not.toContain(SECRET_HASH);
    expect(data).not.toContain(email("other-athlete-a"));
    expect(data).not.toContain(others.id);
  });

  it("an Admin sees their own settings and nobody else's", async () => {
    signInAs(world.admin);

    const data = await dataOf(() => SettingsPage({ searchParams: search() }));

    expect(data).toContain(email("admin"));
    expect(data).not.toContain(email("athlete-a"));
  });
});

describe("Permissions: /training", () => {
  it("shows a user with no club the empty state, nothing of any club", async () => {
    signInAs(world.loner);

    const data = await dataOf(() => TrainingPage({ searchParams: search() }));

    expect(data).toContain("No perteneces a ningún club activo");
    expect(data).not.toContain(world.clubA.id);
  });

  it.each([
    ["a user with no club", () => world.loner],
    ["an Athlete of another club", () => world.athleteB],
    ["the Manager of another club", () => world.managerB],
    ["an Admin", () => world.admin],
  ])("answers 404 to %s who asks for club A", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => TrainingPage({ searchParams: search({ orgId: world.clubA.id }) }))).toBe("404");
  });

  it("answers 404 to a member who asks for a club that is not theirs, and shows nothing of it", async () => {
    signInAs(world.athleteA);

    expect(await thrownBy(() => TrainingPage({ searchParams: search({ orgId: world.clubB.id }) }))).toBe("404");
  });

  it("gives an Athlete only their own schedule, with no RPE and no metrics", async () => {
    const mine = await loggedSession(world.athleteA.id);
    const theirs = await loggedSession(world.otherAthleteA.id);
    signInAs(world.athleteA);

    const data = await dataOf(() => TrainingPage({ searchParams: search() }));

    expect(data).toContain(mine);
    expect(data).not.toContain(theirs);
    expect(data).not.toContain(email("other-athlete-a"));
    expect(data).not.toMatch(/"rpe"|"extra"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("gives a Manager the club's schedule without anyone's RPE or metrics, and nothing of another club", async () => {
    const session = await loggedSession(world.athleteA.id);
    signInAs(world.managerA);

    const data = await dataOf(() => TrainingPage({ searchParams: search() }));

    expect(data).toContain(session);
    expect(data).toContain(email("athlete-a"));
    expect(data).not.toContain(email("athlete-b"));
    expect(data).not.toContain(world.clubB.id);
    expect(data).not.toMatch(/"rpe"|"extra"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("an Athlete expelled from the club loses the page on the next request", async () => {
    signInAs(world.athleteA);
    expect(await dataOf(() => TrainingPage({ searchParams: search({ orgId: world.clubA.id }) }))).toContain(
      world.clubA.id,
    );

    await prisma.membership.delete({
      where: { userId_orgId: { userId: world.athleteA.id, orgId: world.clubA.id } },
    });

    expect(await thrownBy(() => TrainingPage({ searchParams: search({ orgId: world.clubA.id }) }))).toBe("404");
  });
});

describe("Permissions: /club", () => {
  it("shows the Admin every club, with no club-internal training data", async () => {
    await loggedSession(world.athleteA.id);
    signInAs(world.admin);

    const data = await dataOf(() => ClubPage({ searchParams: search() }));

    expect(data).toContain(world.clubA.id);
    expect(data).toContain(world.clubB.id);
    expect(data).not.toMatch(/"rpe"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("shows a Manager the members of their club with their emails, and nothing of another club", async () => {
    signInAs(world.managerA);

    const data = await dataOf(() => ClubPage({ searchParams: search({ orgId: world.clubA.id }) }));

    expect(data).toContain(email("athlete-a"));
    expect(data).toContain(email("other-athlete-a"));
    expect(data).not.toContain(email("athlete-b"));
    expect(data).not.toContain(email("manager-b"));
  });

  it.each([
    ["a Manager", () => world.managerA],
    ["an Athlete", () => world.athleteA],
  ])("shows %s their own club when they ask for a club that is not theirs", async (_who, who) => {
    signInAs(who());

    const data = await dataOf(() => ClubPage({ searchParams: search({ orgId: world.clubB.id }) }));

    expect(data).toContain(world.clubA.id);
    expect(data).not.toContain(world.clubB.id);
    expect(data).not.toContain(email("athlete-b"));
    expect(data).not.toContain(email("manager-b"));
  });

  it("shows an Athlete the club-mates by nick, never by email, and no pending requests", async () => {
    const pending = await prisma.membershipRequest.create({
      data: { orgId: world.clubA.id, userId: world.loner.id, kind: "request", createdBy: world.loner.id },
    });
    signInAs(world.athleteA);

    const data = await dataOf(() => ClubPage({ searchParams: search() }));

    expect(data).toContain(`${PREFIX}other-athlete-a`.slice(-24));
    expect(data).not.toContain(email("other-athlete-a"));
    expect(data).not.toContain(email("manager-a"));
    expect(data).not.toContain(email("loner"));
    expect(data).not.toContain(pending.id);
  });

  it.each([
    ["a Manager", () => world.managerA],
    ["an Athlete", () => world.athleteA],
  ])("shows %s the Club Resources of their club, never where the file is on disk", async (_who, who) => {
    const resource = (orgId: string, name: string) =>
      prisma.clubResource.create({
        data: { orgId, name: `${PREFIX}${name}.pdf`, sizeBytes: 1000, path: `resources/${PREFIX}${name}-on-disk` },
      });
    const mine = await resource(world.clubA.id, "mine");
    const theirs = await resource(world.clubB.id, "theirs");
    signInAs(who());

    const data = await dataOf(() => ClubPage({ searchParams: search({ orgId: world.clubA.id }) }));

    expect(data).toContain(mine.id);
    expect(data).toContain(mine.name);
    expect(data).not.toContain(mine.path);
    expect(data).not.toContain(theirs.id);
  });

  it("shows an Athlete only the Groups they are in", async () => {
    const mine = await prisma.group.create({ data: { orgId: world.clubA.id, name: `${PREFIX}group-mine` } });
    const theirs = await prisma.group.create({ data: { orgId: world.clubA.id, name: `${PREFIX}group-theirs` } });
    await prisma.groupMember.create({ data: { groupId: mine.id, userId: world.athleteA.id } });
    await prisma.groupMember.create({ data: { groupId: theirs.id, userId: world.otherAthleteA.id } });
    signInAs(world.athleteA);

    const data = await dataOf(() => ClubPage({ searchParams: search() }));

    expect(data).toContain(mine.id);
    expect(data).not.toContain(theirs.id);
  });

  it("shows a user with no club their own invitations and requests, and nobody else's", async () => {
    const own = await prisma.membershipRequest.create({
      data: { orgId: world.clubA.id, userId: world.loner.id, kind: "invite", createdBy: world.managerA.id },
    });
    const others = await prisma.membershipRequest.create({
      data: { orgId: world.clubA.id, userId: world.athleteB.id, kind: "invite", createdBy: world.managerA.id },
    });
    signInAs(world.loner);

    const data = await dataOf(() => ClubPage({ searchParams: search() }));

    expect(data).toContain(own.id);
    expect(data).not.toContain(others.id);
    expect(data).not.toContain(email("athlete-a"));
    expect(data).not.toContain(email("manager-a"));
  });
});

describe("Permissions: /club/members/[userId]", () => {
  const profileOf = (userId: string, orgId: string) =>
    MemberClubProfilePage({ params: Promise.resolve({ userId }), searchParams: search({ orgId }) });

  it("shows a club-mate's profile without email and without RPE", async () => {
    await loggedSession(world.athleteA.id);
    signInAs(world.otherAthleteA);

    const data = await dataOf(() => profileOf(world.athleteA.id, world.clubA.id));

    expect(data).toContain(world.athleteA.id);
    expect(data).not.toContain(email("athlete-a"));
    expect(data).not.toMatch(/"rpe"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("hides the statistics unless the member turned them on", async () => {
    await loggedSession(world.athleteA.id);
    signInAs(world.otherAthleteA);
    expect(await dataOf(() => profileOf(world.athleteA.id, world.clubA.id))).not.toMatch(METRIC_MARKER);

    await prisma.user.update({ where: { id: world.athleteA.id }, data: { statsPublic: true } });
    const data = await dataOf(() => profileOf(world.athleteA.id, world.clubA.id));

    expect(data).toMatch(METRIC_MARKER);
    expect(data).not.toMatch(/"rpe"/);
  });

  it.each([
    ["an Athlete of another club", () => world.athleteB],
    ["a user with no club", () => world.loner],
    ["an Admin", () => world.admin],
  ])("answers 404 to %s", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => profileOf(world.athleteA.id, world.clubA.id))).toBe("404");
  });

  it("answers 404 for a user who is not in that club, even to a member", async () => {
    signInAs(world.athleteA);

    expect(await thrownBy(() => profileOf(world.athleteB.id, world.clubA.id))).toBe("404");
  });
});
