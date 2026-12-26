import { randomUUID } from "node:crypto";
import type { NotifyInput } from "@/lib/notifications/notify";
import { runEventRepositoryContract } from "../support/event-repository-contract";
import { InMemoryEventRepository } from "../support/in-memory-event-repository";

// In memory there are no foreign keys: a club is just a new id. A Manager or an Athlete
// is a new id the repository keeps with their club, to know whom to notify. An Athlete
// also keeps their nick, for the Manager's list of Spot Requests
runEventRepositoryContract("in memory", () => {
  // What the fake notify received: a new list per test, like the repository
  const sent: NotifyInput[] = [];
  // What the fake publishEventAttendees received, the same way
  const published: { orgId: string; eventId: string }[] = [];
  // The Events the fake hasPendingReports answers true for, filled by addPendingReport
  const pendingReports = new Set<string>();
  const repo = new InMemoryEventRepository({
    notify: async (_tx, input) => {
      sent.push(input);
      return null;
    },
    publishEventAttendees: async (_tx, orgId, eventId) => {
      published.push({ orgId, eventId });
    },
    hasPendingReports: async (_tx, eventId) => pendingReports.has(eventId),
  });
  return {
    sent: () => sent,
    published: () => published,
    addPendingReport: (eventId) => {
      pendingReports.add(eventId);
    },
    repo,
    createClub: async () => randomUUID(),
    addManager: async (orgId) => repo.addManager(orgId),
    addAthlete: async (orgId, nick) => repo.addAthlete(orgId, nick ?? null),
    addSession: async (orgId, session) => repo.addSession(orgId, session),
    addSpotRequest: async (eventId, userId, status, createdAt) =>
      repo.addSpotRequest(eventId, userId, status, createdAt),
    chatParticipant: async (eventId, userId) => repo.chatParticipant(eventId, userId),
  };
});
