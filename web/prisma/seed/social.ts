// Demo Contacts (#154), so Flow 7 of #238 can run: two Athletes of the same
// Group. Athlete 3 joins Iniciación, where Athlete 1 is, and has asked Athlete 1
// to be Contacts: Athlete 1 sees a pending request.
// Athlete 1 and Athlete 2 are already Contacts, with a DM of three messages (#157).
// Athlete 3 is added here, not in the groups list of seed.ts: the session
// history only uses that list, so Iniciación's history stays as it is and
// Athlete 3 is like someone who just joined.
import type { PrismaClient } from "../../src/generated/prisma/client";
import { orderedPair } from "../../src/lib/social/contact-pair";
import {
  ATHLETE_1_ID,
  ATHLETE_2_ID,
  ATHLETE_3_ID,
  CLUB_ID,
  DM_DEMO_ID,
  DM_MESSAGE_1_ID,
  DM_MESSAGE_2_ID,
  DM_MESSAGE_3_ID,
  GROUP_BEGINNERS_ID,
} from "./ids";

const MINUTE = 60 * 1000;

// passwordHash: the demo users' one, already computed by seed.ts. Returns the
// counts for the seed's counts line
export async function seedSocial(
  db: PrismaClient,
  passwordHash: string,
): Promise<{ users: number; contactRequests: number; contacts: number; dmMessages: number }> {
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

  const dmMessages = await seedDemoDm(db);
  return { users: 1, contactRequests: 1, contacts: 1, dmMessages };
}

// Athlete 1 and Athlete 2 as accepted Contacts, and their DM as accepting opens it
// (openDm in prisma-contact-repository.ts). Returns the messages of the demo DM
async function seedDemoDm(db: PrismaClient): Promise<number> {
  const pair = orderedPair(ATHLETE_1_ID, ATHLETE_2_ID);
  // Deleting the Contact in a demo deletes its row, so the next run makes it again;
  // update: {} keeps a pending request one of them sent after that
  const contact = await db.contact.upsert({
    where: { userA_userB: pair },
    update: {},
    create: { ...pair, status: "accepted", requestedBy: ATHLETE_1_ID },
    select: { status: true },
  });
  // As openDm when accepting: an accepted Contact writes in their DM again. Without it,
  // deleting the Contact left removedAt and the DM stayed read-only (Marta's review on #469)
  const reopen = contact.status === "accepted" ? { removedAt: null } : {};
  // A pair has one DM: if someone already opened theirs in the app, leave it alone
  const other = await db.conversation.findFirst({
    where: {
      id: { not: DM_DEMO_ID },
      kind: "dm",
      AND: [{ participants: { some: { userId: ATHLETE_1_ID } } }, { participants: { some: { userId: ATHLETE_2_ID } } }],
    },
    select: { id: true },
  });
  if (other !== null) {
    await db.conversationParticipant.updateMany({ where: { conversationId: other.id }, data: reopen });
    return 0;
  }
  await db.conversation.upsert({ where: { id: DM_DEMO_ID }, update: {}, create: { id: DM_DEMO_ID, kind: "dm" } });
  for (const userId of [ATHLETE_1_ID, ATHLETE_2_ID]) {
    await db.conversationParticipant.upsert({
      where: { conversationId_userId: { conversationId: DM_DEMO_ID, userId } },
      update: reopen,
      create: { conversationId: DM_DEMO_ID, userId },
    });
  }
  const now = Date.now();
  const messages = [
    { id: DM_MESSAGE_1_ID, authorId: ATHLETE_1_ID, body: "¿Te vienes al rodaje del domingo?", minutesAgo: 30 },
    { id: DM_MESSAGE_2_ID, authorId: ATHLETE_2_ID, body: "¡Claro! ¿A qué hora salimos?", minutesAgo: 25 },
    { id: DM_MESSAGE_3_ID, authorId: ATHLETE_1_ID, body: "A las 9 en la entrada del parque.", minutesAgo: 20 },
  ];
  for (const message of messages) {
    await db.message.upsert({
      where: { id: message.id },
      update: {},
      create: {
        id: message.id,
        conversationId: DM_DEMO_ID,
        authorId: message.authorId,
        body: message.body,
        createdAt: new Date(now - message.minutesAgo * MINUTE),
      },
    });
  }
  // As message-reports.ts: an INSERT with its own id does not move the sequence, so
  // a real message would one day get 920001 and fail. GREATEST: it never goes backwards
  await db.$executeRaw`SELECT setval('messages_id_seq', GREATEST((SELECT MAX(id) FROM messages), (SELECT last_value FROM messages_id_seq)))`;
  return messages.length;
}
