// Demo Feedback (#348): the Manager's to Athlete 1 in "Rodaje con el grupo", the past Event
// with both Athletes approved. Athlete 2 gets none, so the Manager sees both cases. Written
// directly, like seed/events.ts: no notification and no audit row, as nobody acts in the app
import type { PrismaClient } from "../../src/generated/prisma/client";
import { ATHLETE_1_ID, EVENT_GROUP_RUN_ID, MANAGER_ID } from "./ids";

// After seedEvents: the Feedback points to its Event. Returns the count for the seed's line
export async function seedFeedback(db: PrismaClient): Promise<number> {
  const key = { eventId: EVENT_GROUP_RUN_ID, athleteId: ATHLETE_1_ID, managerId: MANAGER_ID };
  // Found by the unique index, not by a fixed id: a Feedback the Manager already wrote by
  // hand is found and left as it is, instead of failing on a second insert (P2002)
  await db.feedback.upsert({
    where: { eventId_athleteId_managerId: key },
    update: {},
    // Health data: the body never goes to the seed's line
    create: { ...key, body: "Buen ritmo todo el rodaje. La próxima vez, guarda algo para el último kilómetro." },
  });
  return 1;
}
