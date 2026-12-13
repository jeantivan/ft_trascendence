import { prisma } from "@/lib/prisma";

// Shared scenario for the permission tests (#367): two clubs and one user per
// way of reaching them. Only the session is faked (auth() from "@/auth");
// the guards, the repositories and the database are the real ones.
//
// In the test file:
//   vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);

let sessionUserId: string | null = null;

// Who the next request comes from; null = nobody signed in
export function signInAs(user: { id: string } | null): void {
  sessionUserId = user?.id ?? null;
}

export const authMock = {
  auth: async () =>
    sessionUserId === null
      ? null
      : { user: { id: sessionUserId }, expires: new Date(Date.now() + 60_000).toISOString() },
};

export interface PermissionWorld {
  // Platform Admin: no club
  admin: { id: string };
  // Club A
  managerA: { id: string };
  athleteA: { id: string };
  otherAthleteA: { id: string };
  // Club B
  managerB: { id: string };
  athleteB: { id: string };
  // Athlete of club A whose account is blocked
  blockedAthleteA: { id: string };
  // Signed up, in no club
  loner: { id: string };
  clubA: { id: string };
  clubB: { id: string };
}

export async function createWorld(prefix: string): Promise<PermissionWorld> {
  const user = (name: string, data: { roleGlobal?: "admin"; blockedAt?: Date } = {}) =>
    prisma.user.create({
      data: { email: `${prefix}${name}@example.com`, nick: `${prefix}${name}`.slice(-24), ...data },
      select: { id: true },
    });
  const club = (name: string) =>
    prisma.organization.create({
      data: { name: `${prefix}${name}`, timezone: "Europe/Madrid" },
      select: { id: true },
    });

  const [admin, managerA, athleteA, otherAthleteA, managerB, athleteB, blockedAthleteA, loner] =
    await Promise.all([
      user("admin", { roleGlobal: "admin" }),
      user("manager-a"),
      user("athlete-a"),
      user("other-athlete-a"),
      user("manager-b"),
      user("athlete-b"),
      user("blocked-athlete-a", { blockedAt: new Date() }),
      user("loner"),
    ]);
  const [clubA, clubB] = await Promise.all([club("club-a"), club("club-b")]);

  await prisma.membership.createMany({
    data: [
      { userId: managerA.id, orgId: clubA.id, role: "manager" },
      { userId: athleteA.id, orgId: clubA.id, role: "athlete" },
      { userId: otherAthleteA.id, orgId: clubA.id, role: "athlete" },
      { userId: blockedAthleteA.id, orgId: clubA.id, role: "athlete" },
      { userId: managerB.id, orgId: clubB.id, role: "manager" },
      { userId: athleteB.id, orgId: clubB.id, role: "athlete" },
    ],
  });

  return { admin, managerA, athleteA, otherAthleteA, managerB, athleteB, blockedAthleteA, loner, clubA, clubB };
}

// Deleting the users and clubs also deletes what hangs from them (onDelete: Cascade)
export async function destroyWorld(prefix: string): Promise<void> {
  signInAs(null);
  await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: prefix } } });
}
