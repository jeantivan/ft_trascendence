// Demo data (issue #19): 1 Admin, 1 Club with 1 Manager,
// 2 Athletes and 2 Groups, plus 6 weeks of session history per Group (issue
// #23, seed/session-logs.ts), 3 notifications (#326, seed/notifications.ts),
// 4 Events with their Spot Requests (#347, seed/events.ts), 1 Feedback
// (#348, seed/feedback.ts), an Event chat with 3 message reports and the
// Admin's 2 notices of them (#156, seed/message-reports.ts), a third Athlete with a Contact request (#154,
// seed/social.ts), Athletes 1 and 2 as Contacts with a 3-message DM (#157, seed/social.ts)
// and manual-test scenarios (no-club, pending requests,
// blocked user, second club and DataExport; #395, seed/demo-scenarios.ts) and
// 1 Club Resource, a PDF (#415, seed/club-resources.ts).
// make dev loads it on every start; in make mode, only when someone runs make
// seed (#213).
// Safe to run many times: every write is an upsert ("create it if it does not
// exist; if it exists, leave it as it is") or an updateMany that only fills
// fields that are still empty. The session history too (#226): a group gets
// it, with its Athletes' health consent, only while none of its range's ids
// exists; a later run leaves it as it is, with the logs typed by hand and the
// Events linked to it. So its dates stay those of the first run, and a change
// to seed/session-logs.ts, a moved firstSessionNumber or a different number
// of Athletes only shows on a new database (make fclean + make dev).
// The three other writes move the notifications id sequence forward past the
// demo ids, never back (setval in seed/notifications.ts), and write to
// /data/uploads, only if missing, the demo DataExport ZIP
// (seed/demo-scenarios.ts, renewing expiresAt if the 7-day window has elapsed)
// and the demo Club Resource PDF (seed/club-resources.ts).
// A database seeded before users had fixed ids fails here with a duplicate
// email: recreate it with make fclean + make dev (or make + make seed).
// WARNING: make fclean DELETES ALL the local data stored in the project's
// Docker volumes (the database and any other volume), not only the demo data.
// Demo users' password is configured via SEED_USER_PASSWORD env var.
import { hashPassword } from "../src/lib/auth/password";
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
} from "./seed/ids";
import { seedClubResources } from "./seed/club-resources";
import { seedEvents } from "./seed/events";
import { seedFeedback } from "./seed/feedback";
import { seedMessageReports } from "./seed/message-reports";
import { seedSocial } from "./seed/social";
import { seedDemoScenarios } from "./seed/demo-scenarios";
import { seedNotifications } from "./seed/notifications";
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

  // After the history: each notification points to a session of its group
  const notificationCount = await seedNotifications(prisma);
  // After the history too: an Event links a Template Session of Iniciación
  const eventCounts = await seedEvents(prisma);
  // After the Events: the Feedback is written in "Rodaje con el grupo"
  const feedbackCount = await seedFeedback(prisma);
  // After the users and the club: an Event of the club with reported messages (#156)
  const reportCounts = await seedMessageReports(prisma);
  // After the club and the Groups: Athlete 3 joins Iniciación (#154)
  const social = await seedSocial(prisma, passwordHash);
  // Extra users, pending club requests, blocked account, second club and DataExport (#395)
  const scenarios = await seedDemoScenarios(prisma, passwordHash, new Date());

  // After the club: a PDF for its members (#415)
  const resourceCount = await seedClubResources(prisma, CLUB_ID);

  // Counts only: RPE and Feedback are health data and never go to logs
  console.log(
    `Seed: ${users.length} users, 1 club, ${members.length} memberships, ${groups.length} groups, ` +
      `${sessionCount} sessions, ${logCount} session logs, ${notificationCount + reportCounts.notifications} notifications, ` +
      `${eventCounts.events} events, ${eventCounts.spotRequests} spot requests, ` +
      `${feedbackCount} feedback, ${reportCounts.reports} message reports, ` +
      `${social.users} more user, ${social.contactRequests} contact request, ` +
      `${social.contacts} contact, ${social.dmMessages} DM messages, ` +
      `${scenarios.users} scenario users, ${scenarios.clubs} more club, ` +
      `${scenarios.memberships} more memberships, ${scenarios.membershipRequests} membership requests, ` +
      `${scenarios.dataExports} data export ready, ${resourceCount} club resource`,
  );
}

main()
  .catch((error) => {
    console.error("SEED FAILED:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
