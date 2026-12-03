// Demo data (issue #19): 1 Admin, 1 Club with 1 Manager,
// 2 Athletes and 2 Groups, plus 6 weeks of session history per Group (issue
// #23, seed/session-logs.ts). make dev loads it on every start; in make mode,
// only when someone runs make seed (#213).
// Safe to run many times: every write is an upsert ("create it if it does not
// exist; if it exists, leave it as it is") or an updateMany that only fills
// fields that are still empty. The session history too (#226): a group gets
// it, with its Athletes' health consent, only while none of its range's ids
// exists; a later run leaves it as it is, with the logs typed by hand and the
// Events linked to it. So its dates stay those of the first run, and a change
// to seed/session-logs.ts, a moved firstSessionNumber or a different number
// of Athletes only shows on a new database (make fclean + make dev).
// A database seeded before users had fixed ids fails here with a duplicate
// email: recreate it with make fclean + make dev (or make + make seed).
// WARNING: make fclean DELETES ALL the local data stored in the project's
// Docker volumes (the database and any other volume), not only the demo data.
// Demo users' password is configured via SEED_USER_PASSWORD env var.
import { hashPassword } from "../src/lib/auth/password";
import { TRAINING_SESSION_UPDATED } from "../src/lib/notifications/catalog";
import { prisma } from "../src/lib/prisma";
import type { GlobalRole, MembershipRole } from "../src/generated/prisma/client";
import {
  ADMIN_ID,
  ATHLETE_1_ID,
  ATHLETE_2_ID,
  CLUB_ID,
  GROUP_ADVANCED_ID,
  GROUP_BEGINNERS_ID,
  MANAGER_ID,
  NOTIFICATION_1_ID,
  NOTIFICATION_2_ID,
  NOTIFICATION_3_ID,
} from "./seed/ids";
import { ensureNotifications } from "./seed/notifications";
import { seededRandom } from "./seed/random";
import { ensureSessionHistory } from "./seed/session-history";
import { generateSessionHistory, historyStart, maxSessionCount, sessionId } from "./seed/session-logs";

async function main() {
  // firstSessionNumber: each group's session ids start there. A group uses at
  // most maxSessionCount(its Athletes) ids from it.
  const groups = [
    { id: GROUP_BEGINNERS_ID, name: "Iniciación", level: "inicial", objective: "carrera corta", athleteIds: [ATHLETE_1_ID], firstSessionNumber: 101 },
    { id: GROUP_ADVANCED_ID, name: "Avanzado", level: "avanzado", objective: "maratón", athleteIds: [ATHLETE_2_ID], firstSessionNumber: 201 },
  ];
  // The id ranges of two groups must not overlap, or one group's sessions
  // would make the other look as if it already had its history, which would
  // then never be created. Checked before any write.
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i];
      const b = groups[j];
      // Ranges [first, end): end is the first number the group never uses
      const aEnd = a.firstSessionNumber + maxSessionCount(a.athleteIds.length);
      const bEnd = b.firstSessionNumber + maxSessionCount(b.athleteIds.length);
      if (a.firstSessionNumber < bEnd && b.firstSessionNumber < aEnd) {
        throw new Error(
          `Session id ranges overlap: ${a.name} [${a.firstSessionNumber}, ${aEnd}) and ` +
            `${b.name} [${b.firstSessionNumber}, ${bEnd}). Move a firstSessionNumber.`,
        );
      }
    }
  }

  const seedPassword = process.env.SEED_USER_PASSWORD;
  if (!seedPassword) {
    throw new Error("Missing required environment variable: SEED_USER_PASSWORD");
  }
  const passwordHash = await hashPassword(seedPassword);
  // First day of the session history, also the date of the health consent
  // given with it, so no RPE predates it. Only used by a group that has no
  // history yet: an existing history keeps the dates of the run that created it.
  const start = historyStart(new Date());

  // nick = name shown in the app
  const users: { id: string; email: string; nick: string; roleGlobal: GlobalRole }[] = [
    { id: ADMIN_ID, email: "admin@demo.local", nick: "Admin", roleGlobal: "admin" },
    { id: MANAGER_ID, email: "manager@demo.local", nick: "Manager", roleGlobal: "user" },
    { id: ATHLETE_1_ID, email: "athlete1@demo.local", nick: "Uno", roleGlobal: "user" },
    { id: ATHLETE_2_ID, email: "athlete2@demo.local", nick: "Dos", roleGlobal: "user" },
  ];
  for (const user of users) {
    await prisma.user.upsert({
      where: { id: user.id },
      update: {},
      create: { ...user, passwordHash },
    });
  }

  await prisma.user.updateMany({
    where: {
      id: { in: users.map((user) => user.id) },
      passwordHash: null,
    },
    data: { passwordHash },
  });

  await prisma.organization.upsert({
    where: { id: CLUB_ID },
    update: {},
    create: {
      id: CLUB_ID,
      name: "Club Demo",
      description: "Club de prueba para desarrollo",
      timezone: "Europe/Madrid",
    },
  });

  const members: { userId: string; role: MembershipRole }[] = [
    { userId: MANAGER_ID, role: "manager" },
    { userId: ATHLETE_1_ID, role: "athlete" },
    { userId: ATHLETE_2_ID, role: "athlete" },
  ];
  for (const member of members) {
    await prisma.membership.upsert({
      where: { userId_orgId: { userId: member.userId, orgId: CLUB_ID } },
      update: {},
      create: { userId: member.userId, orgId: CLUB_ID, role: member.role },
    });
  }

  // Fixed seed: every run and every machine get the same history. One generator
  // for both groups, or they would get identical histories.
  const random = seededRandom(42);
  let sessionCount = 0;
  let logCount = 0;
  for (const group of groups) {
    await prisma.group.upsert({
      where: { id: group.id },
      update: {},
      create: { id: group.id, orgId: CLUB_ID, name: group.name, level: group.level, objective: group.objective },
    });
    for (const athleteId of group.athleteIds) {
      await prisma.groupMember.upsert({
        where: { groupId_userId: { groupId: group.id, userId: athleteId } },
        update: {},
        create: { groupId: group.id, userId: athleteId },
      });
    }

    const history = generateSessionHistory({
      athleteIds: group.athleteIds,
      orgId: CLUB_ID,
      groupId: group.id,
      firstSessionNumber: group.firstSessionNumber,
      start,
      random,
    });
    // The group's whole id range, not only the ids of this run: an earlier run
    // may have used ids that this one does not
    const rangeIds: string[] = [];
    const rangeEnd = group.firstSessionNumber + maxSessionCount(group.athleteIds.length);
    for (let number = group.firstSessionNumber; number < rangeEnd; number++) {
      rangeIds.push(sessionId(number));
    }
    // Created only if the group has no history yet (#226): a later run leaves
    // it as it is, with the logs typed by hand and the Events linked to it.
    // Demo data only: it gives the health consent on the Athletes' behalf, with
    // the history, each time it is created from scratch. In the app, only the
    // user gives consent.
    await ensureSessionHistory(prisma, {
      rangeIds,
      history,
      consent: { athleteIds: group.athleteIds, at: start },
    });
    sessionCount += history.sessions.length;
    logCount += history.logs.length;
  }

  // Each notification points to the first session of its group, read from the database:
  // the history is created only once (#226), so this run's generated ids might not exist
  async function firstGroupSessionId(groupId: string): Promise<string> {
    const session = await prisma.trainingSession.findFirst({
      where: { groupId },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    if (session === null) {
      throw new Error(`Group ${groupId} has no session for its demo notification`);
    }
    return session.id;
  }
  const beginnersPayload = { orgId: CLUB_ID, sessionId: await firstGroupSessionId(GROUP_BEGINNERS_ID), groupId: GROUP_BEGINNERS_ID };
  const advancedPayload = { orgId: CLUB_ID, sessionId: await firstGroupSessionId(GROUP_ADVANCED_ID), groupId: GROUP_ADVANCED_ID };
  const notifications = [
    { id: NOTIFICATION_1_ID, userId: ATHLETE_1_ID, type: TRAINING_SESSION_UPDATED, payload: beginnersPayload, readAt: null },
    { id: NOTIFICATION_2_ID, userId: ATHLETE_1_ID, type: TRAINING_SESSION_UPDATED, payload: beginnersPayload, readAt: new Date() },
    { id: NOTIFICATION_3_ID, userId: ATHLETE_2_ID, type: TRAINING_SESSION_UPDATED, payload: advancedPayload, readAt: null },
  ];
  await ensureNotifications(prisma, notifications);

  // Counts only: RPE is health data and never goes to logs
  console.log(
    `Seed: ${users.length} users, 1 club, ${members.length} memberships, ${groups.length} groups, ` +
      `${sessionCount} sessions, ${logCount} session logs, ${notifications.length} notifications ready`,
  );
}

main()
  .catch((error) => {
    console.error("SEED FAILED:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
