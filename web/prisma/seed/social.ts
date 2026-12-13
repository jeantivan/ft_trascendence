// Demo Contacts (#154), so Flow 7 of #238 can run: two Athletes of the same
// Group. Athlete 3 joins Iniciación, where Athlete 1 is, and has asked Athlete 1
// to be Contacts: Athlete 1 sees a pending request.
// Athlete 3 is added here, not in the groups list of seed.ts: the session
// history only uses that list, so Iniciación's history stays as it is and
// Athlete 3 is like someone who just joined.
import type { PrismaClient } from "../../src/generated/prisma/client";
import { orderedPair } from "../../src/lib/social/contact-pair";
import { ATHLETE_1_ID, ATHLETE_3_ID, CLUB_ID, GROUP_BEGINNERS_ID } from "./ids";

// passwordHash: the demo users' one, already computed by seed.ts. Returns the
// counts for the seed's counts line
export async function seedSocial(
  db: PrismaClient,
  passwordHash: string,
): Promise<{ users: number; contactRequests: number }> {
  await db.user.upsert({
    where: { id: ATHLETE_3_ID },
    update: {},
    create: { id: ATHLETE_3_ID, email: "athlete3@demo.local", nick: "Tres", roleGlobal: "user", passwordHash },
  });
  // Like seed.ts does for the other users: fill the password only if empty
  await db.user.updateMany({ where: { id: ATHLETE_3_ID, passwordHash: null }, data: { passwordHash } });
  await db.membership.upsert({
    where: { userId_orgId: { userId: ATHLETE_3_ID, orgId: CLUB_ID } },
    update: {},
    create: { userId: ATHLETE_3_ID, orgId: CLUB_ID, role: "athlete" },
  });
  await db.groupMember.upsert({
    where: { groupId_userId: { groupId: GROUP_BEGINNERS_ID, userId: ATHLETE_3_ID } },
    update: {},
    create: { groupId: GROUP_BEGINNERS_ID, userId: ATHLETE_3_ID },
  });

  // Stored with the ordered pair, as the repository does. update: {} keeps it
  // as it is if it was accepted in an earlier demo
  const pair = orderedPair(ATHLETE_3_ID, ATHLETE_1_ID);
  await db.contact.upsert({
    where: { userA_userB: pair },
    update: {},
    create: { ...pair, status: "pending", requestedBy: ATHLETE_3_ID },
  });

  return { users: 1, contactRequests: 1 };
}
