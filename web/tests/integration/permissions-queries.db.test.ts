// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccountForAdmin, getAccountsPageForAdmin } from "@/lib/admin/queries";
import {
  getAdminClubWorkspace,
  getCatalog,
  getClubGroupPeople,
  getClubGroups,
  getClubProfileMembers,
  getClubResources,
  getManagerClubData,
  getMemberClubProfile,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
  userHasClub,
} from "@/lib/org/queries";
import { prisma } from "@/lib/prisma";
import { getTrainingPageData } from "@/lib/training/queries";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the read queries pages call (#367, matrix #2): each query is called
// directly, with the real guards and database; only the session is faked. The pages battery
// checks what a page shows; this one checks each query answers for itself, so a page that
// stops calling the guard cannot widen what the query returns.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);
// The queries import "server-only", which throws outside a Next.js server build
vi.mock("server-only", () => ({}));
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

const PREFIX = "permissions-queries-";
const SIGNED_OUT = "redirect /auth/signed-out";
const BLOCKED = "redirect /auth/signed-out?reason=blocked";
const MISSING_ID = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";
const SECRET_HASH = "SECRET-HASH-MUST-NOT-LEAVE";
// Marker metrics of the logged session. They are matched as whole numbers: a bare "98765" also
// appears inside a random UUID now and then, and that made the battery fail by chance (#419). A
// UUID group is never delimited by non-hex characters on both sides, so this cannot match one.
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
const text = (value: unknown) => JSON.stringify(value);

async function thrownBy(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "nothing thrown";
  } catch (error) {
    return (error as Error).message;
  }
}

type Person = () => { id: string };
type QueryCall = [string, () => Promise<unknown>];

// Every query that needs a session at all
const ALL_QUERIES: QueryCall[] = [
  ["getCatalog", () => getCatalog()],
  ["getMyMembershipRequests", () => getMyMembershipRequests()],
  ["getMyClubs", () => getMyClubs()],
  ["userHasClub", () => userHasClub()],
  ["getOrganizationPage", () => getOrganizationPage(world.clubA.id)],
  ["getManagerClubData", () => getManagerClubData(world.clubA.id)],
  ["getClubGroupPeople", () => getClubGroupPeople(world.clubA.id)],
  ["getAdminClubWorkspace", () => getAdminClubWorkspace()],
  ["getClubGroups", () => getClubGroups(world.clubA.id)],
  ["getClubProfileMembers", () => getClubProfileMembers(world.clubA.id)],
  ["getClubResources", () => getClubResources(world.clubA.id)],
  ["getMemberClubProfile", () => getMemberClubProfile(world.clubA.id, world.athleteA.id)],
  ["getTrainingPageData", () => getTrainingPageData()],
  ["getAccountsPageForAdmin", () => getAccountsPageForAdmin(undefined)],
  ["getAccountForAdmin", () => getAccountForAdmin(world.athleteA.id)],
];

describe("Permissions: queries need a live account", () => {
  it.each(ALL_QUERIES)("%s sends nobody to sign in", async (_name, call) => {
    signInAs(null);

    expect(await thrownBy(call)).toBe(SIGNED_OUT);
  });

  it.each(ALL_QUERIES)("%s refuses a blocked account", async (_name, call) => {
    signInAs(world.blockedAthleteA);

    expect(await thrownBy(call)).toBe(BLOCKED);
  });
});

// Who may call each club query, by the matrix: who gets an answer, who gets 404 (not a member
// of that club) and who gets 403 (member with the wrong role)
interface ClubQuery {
  name: string;
  call: (orgId: string) => Promise<unknown>;
  allowed: Array<[string, Person]>;
  forbidden: Array<[string, Person]>;
}
const A = {
  managerA: ["the Manager of the club", () => world.managerA] as [string, Person],
  athleteA: ["an Athlete of the club", () => world.athleteA] as [string, Person],
  admin: ["an Admin", () => world.admin] as [string, Person],
};
const OUTSIDERS: Array<[string, Person]> = [
  ["the Manager of another club", () => world.managerB],
  ["an Athlete of another club", () => world.athleteB],
  ["a user with no club", () => world.loner],
];
const CLUB_QUERIES: ClubQuery[] = [
  {
    name: "getOrganizationPage",
    call: getOrganizationPage,
    allowed: [A.managerA, A.athleteA, A.admin],
    forbidden: [],
  },
  {
    name: "getManagerClubData",
    call: getManagerClubData,
    allowed: [A.managerA],
    forbidden: [A.athleteA, A.admin],
  },
  {
    name: "getClubGroupPeople",
    call: getClubGroupPeople,
    allowed: [A.managerA],
    forbidden: [A.athleteA, A.admin],
  },
  {
    name: "getClubGroups",
    call: getClubGroups,
    allowed: [A.managerA, A.athleteA, A.admin],
    forbidden: [],
  },
  {
    name: "getClubProfileMembers",
    call: getClubProfileMembers,
    allowed: [A.managerA, A.athleteA],
    forbidden: [A.admin],
  },
  {
    name: "getClubResources",
    call: getClubResources,
    allowed: [A.managerA, A.athleteA],
    forbidden: [A.admin],
  },
];

describe.each(CLUB_QUERIES)("Permissions: $name", ({ call, allowed, forbidden }) => {
  it.each(allowed)("answers %s", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => call(world.clubA.id))).toBe("nothing thrown");
  });

  it.each([...forbidden.map(([who, person]) => [who, person] as const), ...OUTSIDERS])(
    "refuses %s",
    async (_who, who) => {
      signInAs(who());

      expect(["403", "404"]).toContain(await thrownBy(() => call(world.clubA.id)));
    },
  );

  it("answers 404 for a club that does not exist or an id that is not one", async () => {
    signInAs(world.managerA);

    expect(await thrownBy(() => call(MISSING_ID))).toBe("404");
    expect(await thrownBy(() => call("not-an-id"))).toBe("404");
  });
});

describe("Permissions: club queries only return their own club", () => {
  it("getManagerClubData: a Manager gets the emails of their club and none of another", async () => {
    signInAs(world.managerA);

    const data = text(await getManagerClubData(world.clubA.id));

    expect(data).toContain(email("athlete-a"));
    expect(data).not.toContain(email("athlete-b"));
    expect(data).not.toContain(email("manager-b"));
  });

  it("getManagerClubData: the Manager of club A is refused club B", async () => {
    signInAs(world.managerA);

    expect(await thrownBy(() => getManagerClubData(world.clubB.id))).toBe("404");
  });

  it("getClubProfileMembers: never returns an email, and only the club's members", async () => {
    signInAs(world.athleteA);

    const data = text(await getClubProfileMembers(world.clubA.id));

    expect(data).toContain(world.otherAthleteA.id);
    expect(data).not.toContain("@example.com");
    expect(data).not.toContain(world.athleteB.id);
  });

  it("getClubGroups: an Athlete gets only the Groups they are in, a Manager gets all", async () => {
    const mine = await prisma.group.create({ data: { orgId: world.clubA.id, name: `${PREFIX}mine` } });
    const theirs = await prisma.group.create({ data: { orgId: world.clubA.id, name: `${PREFIX}theirs` } });
    await prisma.groupMember.create({ data: { groupId: mine.id, userId: world.athleteA.id } });
    await prisma.groupMember.create({ data: { groupId: theirs.id, userId: world.otherAthleteA.id } });

    signInAs(world.athleteA);
    const athleteView = text(await getClubGroups(world.clubA.id));
    signInAs(world.managerA);
    const managerView = text(await getClubGroups(world.clubA.id));

    expect(athleteView).toContain(mine.id);
    expect(athleteView).not.toContain(theirs.id);
    expect(managerView).toContain(mine.id);
    expect(managerView).toContain(theirs.id);
  });

  it("getClubGroupPeople: lists the Athletes of the club and none of another", async () => {
    signInAs(world.managerA);

    const data = text(await getClubGroupPeople(world.clubA.id));

    expect(data).toContain(world.athleteA.id);
    expect(data).not.toContain(world.athleteB.id);
  });

  it("getAdminClubWorkspace: the Admin gets every club and no password hash; others get 404", async () => {
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { passwordHash: SECRET_HASH } });
    signInAs(world.admin);

    const data = text(await getAdminClubWorkspace());

    expect(data).toContain(world.clubA.id);
    expect(data).toContain(world.clubB.id);
    expect(data).not.toContain(SECRET_HASH);
    for (const who of [world.managerA, world.athleteA, world.loner]) {
      signInAs(who);
      expect(await thrownBy(() => getAdminClubWorkspace())).toBe("404");
    }
  });

  it("a Manager removed from the club is refused on the next call", async () => {
    signInAs(world.managerA);
    expect(await thrownBy(() => getManagerClubData(world.clubA.id))).toBe("nothing thrown");

    await prisma.membership.delete({
      where: { userId_orgId: { userId: world.managerA.id, orgId: world.clubA.id } },
    });

    expect(await thrownBy(() => getManagerClubData(world.clubA.id))).toBe("404");
  });
});

describe("Permissions: queries of the user's own rows", () => {
  it("getMyMembershipRequests: only the signed-in user's rows", async () => {
    const own = await prisma.membershipRequest.create({
      data: { orgId: world.clubA.id, userId: world.loner.id, kind: "invite", createdBy: world.managerA.id },
    });
    const others = await prisma.membershipRequest.create({
      data: { orgId: world.clubA.id, userId: world.athleteB.id, kind: "invite", createdBy: world.managerA.id },
    });
    signInAs(world.loner);

    const data = text(await getMyMembershipRequests());

    expect(data).toContain(own.id);
    expect(data).not.toContain(others.id);
  });

  it("getMyClubs and userHasClub: only the session user's clubs", async () => {
    signInAs(world.athleteA);
    const mine = text(await getMyClubs());

    expect(mine).toContain(world.clubA.id);
    expect(mine).not.toContain(world.clubB.id);
    expect(await userHasClub()).toBe(true);

    signInAs(world.loner);
    expect(await getMyClubs()).toEqual([]);
    expect(await userHasClub()).toBe(false);
  });

  it("getCatalog: any signed-in user gets club names, never members or emails", async () => {
    signInAs(world.loner);

    const data = text(await getCatalog());

    expect(data).toContain(world.clubA.id);
    expect(data).not.toContain("@example.com");
  });
});

describe("Permissions: getMemberClubProfile", () => {
  it("shows a club-mate's profile to a member, without email", async () => {
    signInAs(world.otherAthleteA);

    const data = text(await getMemberClubProfile(world.clubA.id, world.athleteA.id));

    expect(data).toContain(world.athleteA.id);
    expect(data).not.toContain(email("athlete-a"));
  });

  it.each([...OUTSIDERS, A.admin])("answers 404 to %s", async (_who, who) => {
    signInAs(who());

    expect(["403", "404"]).toContain(await thrownBy(() => getMemberClubProfile(world.clubA.id, world.athleteA.id)));
  });

  it("answers 404 for a user who is not in the club, or an id that is not one", async () => {
    signInAs(world.athleteA);

    expect(await thrownBy(() => getMemberClubProfile(world.clubA.id, world.athleteB.id))).toBe("404");
    expect(await thrownBy(() => getMemberClubProfile(world.clubA.id, "not-an-id"))).toBe("404");
  });

  it("gives out the statistics only when the member turned them on, and never the RPE", async () => {
    const session = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: new Date("2026-12-01T08:00:00Z"),
        athleteId: world.athleteA.id,
      },
    });
    await prisma.sessionLog.create({
      data: {
        sessionId: session.id,
        athleteId: world.athleteA.id,
        completed: true,
        rpe: 8,
        distanceM: DISTANCE_M,
        durationS: DURATION_S,
        performedAt: new Date("2026-12-01T09:00:00Z"),
      },
    });
    signInAs(world.otherAthleteA);
    expect(text(await getMemberClubProfile(world.clubA.id, world.athleteA.id))).not.toMatch(METRIC_MARKER);

    await prisma.user.update({ where: { id: world.athleteA.id }, data: { statsPublic: true } });
    const data = text(await getMemberClubProfile(world.clubA.id, world.athleteA.id));

    expect(data).toMatch(METRIC_MARKER);
    expect(data).not.toMatch(/"rpe"/);
  });
});

describe("Permissions: getTrainingPageData", () => {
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

  it.each([
    ["a user with no club", () => world.loner],
    ["an Athlete of another club", () => world.athleteB],
    ["the Manager of another club", () => world.managerB],
    ["an Admin", () => world.admin],
  ])("answers 404 to %s who asks for club A", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => getTrainingPageData(world.clubA.id))).toBe("404");
  });

  it("answers 404 for a club that does not exist or an id that is not one", async () => {
    signInAs(world.managerA);

    expect(await thrownBy(() => getTrainingPageData(MISSING_ID))).toBe("404");
    expect(await thrownBy(() => getTrainingPageData("not-an-id"))).toBe("404");
  });

  it("an Admin or a user with no club gets the no-club answer, with nothing of any club", async () => {
    for (const who of [world.admin, world.loner]) {
      signInAs(who);

      expect(await getTrainingPageData()).toEqual({ status: "no-club" });
    }
  });

  it("an Athlete gets their own sessions only, with no RPE and no metrics", async () => {
    const mine = await loggedSession(world.athleteA.id);
    const theirs = await loggedSession(world.otherAthleteA.id);
    signInAs(world.athleteA);

    const data = text(await getTrainingPageData());

    expect(data).toContain(mine);
    expect(data).not.toContain(theirs);
    expect(data).not.toContain(email("other-athlete-a"));
    expect(data).not.toMatch(/"rpe"|"extra"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });

  it("a Manager gets their club only, with no RPE and no metrics", async () => {
    const session = await loggedSession(world.athleteA.id);
    signInAs(world.managerA);

    const data = text(await getTrainingPageData());

    expect(data).toContain(session);
    expect(data).not.toContain(world.clubB.id);
    expect(data).not.toContain(email("athlete-b"));
    expect(data).not.toMatch(/"rpe"|"extra"/);
    expect(data).not.toMatch(METRIC_MARKER);
  });
});

describe("Permissions: Admin account queries", () => {
  it.each([
    ["a Manager", () => world.managerA],
    ["an Athlete", () => world.athleteA],
    ["a user with no club", () => world.loner],
  ])("answer 404 to %s", async (_who, who) => {
    signInAs(who());

    expect(await thrownBy(() => getAccountsPageForAdmin(undefined))).toBe("404");
    expect(await thrownBy(() => getAccountForAdmin(world.athleteA.id))).toBe("404");
  });

  it("give the Admin accounts with no secret columns and no RPE", async () => {
    await prisma.user.update({ where: { id: world.athleteA.id }, data: { passwordHash: SECRET_HASH } });
    signInAs(world.admin);

    const list = text(await getAccountsPageForAdmin(undefined));
    const one = text(await getAccountForAdmin(world.athleteA.id));

    expect(list).toContain(email("athlete-a"));
    expect(one).toContain(email("athlete-a"));
    for (const data of [list, one]) {
      expect(data).not.toContain(SECRET_HASH);
      expect(data).not.toMatch(/passwordHash|totpSecret|"rpe"/);
    }
  });

  it("show page 1 for any ?page= that is not a whole number from 1 to 999999", async () => {
    signInAs(world.admin);

    for (const page of ["abc", "-3", "2.5", "0", "12345678901234567890", ["2", "3"], undefined]) {
      expect((await getAccountsPageForAdmin(page)).page).toBe(1);
    }
    expect((await getAccountsPageForAdmin("2")).page).toBe(2);
  });

  it("getAccountForAdmin gives null for an unknown or malformed id", async () => {
    signInAs(world.admin);

    expect(await getAccountForAdmin(MISSING_ID)).toBeNull();
    expect(await getAccountForAdmin("not-an-id")).toBeNull();
  });
});
