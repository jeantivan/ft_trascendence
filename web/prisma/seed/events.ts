// Demo Events (#347), so /events has something to show right after make dev: a
// meetup with requests, one without, a cancelled one and a past one with its
// Template Session. Written directly, without the Server Actions or notify():
// nobody is connected while the seed runs.
import type { PrismaClient, SpotRequestStatus } from "../../src/generated/prisma/client";
import {
  ATHLETE_1_ID,
  ATHLETE_2_ID,
  CLUB_ID,
  EVENT_GROUP_RUN_CHAT_ID,
  EVENT_GROUP_RUN_ID,
  EVENT_HILLS_CHAT_ID,
  EVENT_HILLS_ID,
  EVENT_LONG_RUN_CHAT_ID,
  EVENT_LONG_RUN_ID,
  EVENT_TRACK_CHAT_ID,
  EVENT_TRACK_ID,
  GROUP_BEGINNERS_ID,
  MANAGER_ID,
} from "./ids";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SeedEvent {
  id: string;
  // Every Event has its chat, as createEvent makes them together
  chatId: string;
  title: string;
  location: string;
  startsAt: Date;
  // A Template Session of the club, or null for a meetup without one
  sessionId: string | null;
  cancelledAt: Date | null;
  requests: { userId: string; status: SpotRequestStatus }[];
}

// Creates the Event with its chat, its Spot Requests and the chat row of each
// approved Athlete, as approveSpot does. update: {} leaves existing rows as they
// are, so what the demo changed by hand (an approval, a cancellation) stays
export async function ensureEvent(db: PrismaClient, event: SeedEvent) {
  // chatId and requests are not columns of events
  const { chatId, requests, ...columns } = event;
  await db.event.upsert({
    where: { id: event.id },
    update: {},
    // Nested write: Prisma inserts the Event and its chat in one transaction, as in createEvent
    create: {
      ...columns,
      orgId: CLUB_ID,
      createdBy: MANAGER_ID,
      conversation: { create: { id: chatId, kind: "event" } },
    },
  });
  for (const request of requests) {
    await db.spotRequest.upsert({
      where: { eventId_userId: { eventId: event.id, userId: request.userId } },
      update: {},
      create: { eventId: event.id, userId: request.userId, status: request.status },
    });
    // The seed's status, not the database's: a request the Manager approved by
    // hand already got its chat row from approveSpot
    if (request.status === "approved") {
      await db.conversationParticipant.upsert({
        where: { conversationId_userId: { conversationId: chatId, userId: request.userId } },
        update: {},
        create: { conversationId: chatId, userId: request.userId },
      });
    }
  }
}

// The four Events of #347. Dates come from now, but only the first run writes
// them: update: {} keeps them. Returns the counts for the seed's line
export async function seedEvents(db: PrismaClient): Promise<{ events: number; spotRequests: number }> {
  const now = Date.now();
  const groupRunStartsAt = new Date(now - 3 * DAY_MS);
  const groupRunSessionId = await templateSessionBefore(db, GROUP_BEGINNERS_ID, groupRunStartsAt);
  const events: SeedEvent[] = [
    {
      id: EVENT_TRACK_ID, chatId: EVENT_TRACK_CHAT_ID, title: "Series en pista", location: "Pista municipal",
      startsAt: new Date(now + 3 * DAY_MS), sessionId: null, cancelledAt: null,
      requests: [{ userId: ATHLETE_1_ID, status: "approved" }, { userId: ATHLETE_2_ID, status: "pending" }],
    },
    {
      id: EVENT_LONG_RUN_ID, chatId: EVENT_LONG_RUN_CHAT_ID, title: "Tirada larga del sábado", location: "Paseo del río",
      startsAt: new Date(now + 10 * DAY_MS), sessionId: null, cancelledAt: null, requests: [],
    },
    {
      id: EVENT_HILLS_ID, chatId: EVENT_HILLS_CHAT_ID, title: "Cuestas en el parque", location: "Entrada del parque",
      startsAt: new Date(now + 5 * DAY_MS), sessionId: null, cancelledAt: new Date(now),
      requests: [{ userId: ATHLETE_1_ID, status: "approved" }],
    },
    {
      id: EVENT_GROUP_RUN_ID, chatId: EVENT_GROUP_RUN_CHAT_ID, title: "Rodaje con el grupo", location: "Parque del Oeste",
      startsAt: groupRunStartsAt, sessionId: groupRunSessionId, cancelledAt: null,
      requests: [{ userId: ATHLETE_1_ID, status: "approved" }, { userId: ATHLETE_2_ID, status: "approved" }],
    },
  ];
  let spotRequests = 0;
  for (const event of events) {
    await ensureEvent(db, event);
    spotRequests += event.requests.length;
  }
  return { events: events.length, spotRequests };
}

// The group's last Template Session before the Event, read from the database: the
// history is created only once (#226), so this run's generated ids might not
// exist. The same filter as sessionIsValid, so the app would accept the link
async function templateSessionBefore(db: PrismaClient, groupId: string, before: Date): Promise<string> {
  const session = await db.trainingSession.findFirst({
    where: { orgId: CLUB_ID, groupId, origin: "template", athleteId: null, scheduledAt: { lt: before } },
    // id as a tie-breaker: two sessions at the same time always give the same one
    orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (session === null) {
    throw new Error(`Group ${groupId} has no Template Session before ${before.toISOString()}`);
  }
  return session.id;
}
