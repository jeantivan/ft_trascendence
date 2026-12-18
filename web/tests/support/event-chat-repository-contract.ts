import { describe, expect, it } from "vitest";
import type { EventChatRepository } from "@/lib/events/chat-repository";

// A fixed "now", so no test depends on the clock
const NOW = new Date("2030-01-01T10:00:00.000Z");
// A moment after NOW: removedAt, deletedAt and a later message use it
const LATER = new Date("2030-01-01T11:00:00.000Z");
// A valid id that no Event has
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333337";

// What each implementation gives the contract: the repository, and a way to put in
// it what the interface cannot create (Events, Spot Requests and memberships are
// other modules)
export interface EventChatFixture {
  repo: EventChatRepository;
  // A new club, empty
  createClub(): Promise<string>;
  // A new user who is a Manager or an Athlete of that club; returns their id
  addMember(orgId: string, role: "manager" | "athlete", nick?: string, image?: string | null): Promise<string>;
  // A new Event of that club, with its chat; returns its id
  addEvent(orgId: string): Promise<string>;
  // The Athlete's row in the chat: removedAt null when admitted, set when they
  // withdrew or were expelled (what EventRepository writes)
  setChatParticipant(eventId: string, userId: string, removedAt: Date | null): Promise<void>;
  cancelEvent(eventId: string): Promise<void>;
  // The user is no longer a member (what leaving the club does to memberships)
  removeMembership(orgId: string, userId: string): Promise<void>;
}

function messagesOf(result: Awaited<ReturnType<EventChatRepository["listMessages"]>>) {
  if (!result.ok) {
    throw new Error(`expected the chat to be readable, got ${result.reason}`);
  }
  return result.messages;
}

function idOf(result: Awaited<ReturnType<EventChatRepository["postMessage"]>>): bigint {
  if (!result.ok) {
    throw new Error(`expected the message to be posted, got ${result.reason}`);
  }
  return result.messageId;
}

export function runEventChatRepositoryContract(name: string, setup: () => EventChatFixture) {
  describe(`EventChatRepository contract (${name})`, () => {
    // A club with a Manager, an admitted Athlete and an Event
    async function newChat() {
      const fixture = setup();
      const orgId = await fixture.createClub();
      const managerId = await fixture.addMember(orgId, "manager", "Coach", "/api/files/coach-avatar");
      const athleteId = await fixture.addMember(orgId, "athlete", "Runner");
      const eventId = await fixture.addEvent(orgId);
      await fixture.setChatParticipant(eventId, athleteId, null);
      return { fixture, repo: fixture.repo, orgId, managerId, athleteId, eventId };
    }

    describe("postMessage and listMessages", () => {
      it("lists the messages oldest first, with the author's nick, to who may write", async () => {
        const { repo, orgId, managerId, athleteId, eventId } = await newChat();

        const first = idOf(await repo.postMessage(orgId, eventId, managerId, "Salimos a las 9", NOW));
        const second = idOf(await repo.postMessage(orgId, eventId, athleteId, "Allí estaré", LATER));

        const result = await repo.listMessages(orgId, eventId, athleteId, null);
        expect(result).toEqual({
          ok: true,
          access: "write",
          messages: [
            { id: first, authorId: managerId, authorNick: "Coach", authorImage: "/api/files/coach-avatar", body: "Salimos a las 9", createdAt: NOW, deleted: false },
            { id: second, authorId: athleteId, authorNick: "Runner", authorImage: null, body: "Allí estaré", createdAt: LATER, deleted: false },
          ],
        });
        expect(second > first).toBe(true);
      });
      it("lists only the messages after afterId", async () => {
        const { repo, orgId, managerId, eventId } = await newChat();
        const first = idOf(await repo.postMessage(orgId, eventId, managerId, "uno", NOW));
        const second = idOf(await repo.postMessage(orgId, eventId, managerId, "dos", NOW));

        const messages = messagesOf(await repo.listMessages(orgId, eventId, managerId, first));
        expect(messages.map((message) => message.id)).toEqual([second]);
      });
      it("lets an Athlete who withdrew or was expelled read, but not post", async () => {
        const { fixture, repo, orgId, managerId, athleteId, eventId } = await newChat();
        await repo.postMessage(orgId, eventId, managerId, "Hola", NOW);
        await fixture.setChatParticipant(eventId, athleteId, LATER);

        const posted = await repo.postMessage(orgId, eventId, athleteId, "¿Sigo?", LATER);
        const read = await repo.listMessages(orgId, eventId, athleteId, null);
        expect(posted).toEqual({ ok: false, reason: "read-only" });
        expect(read.ok && read.access).toBe("read");
        expect(messagesOf(read).map((message) => message.body)).toEqual(["Hola"]);
      });
      it("leaves a cancelled Event read only, for the Manager too", async () => {
        const { fixture, repo, orgId, managerId, athleteId, eventId } = await newChat();
        await fixture.cancelEvent(eventId);

        expect(await repo.postMessage(orgId, eventId, managerId, "Hola", NOW)).toEqual({
          ok: false,
          reason: "cancelled",
        });
        expect(await repo.postMessage(orgId, eventId, athleteId, "Hola", NOW)).toEqual({
          ok: false,
          reason: "cancelled",
        });
        const read = await repo.listMessages(orgId, eventId, athleteId, null);
        expect(read.ok && read.access).toBe("read");
      });
      it("answers forbidden to a member who was never admitted", async () => {
        const { fixture, repo, orgId, eventId } = await newChat();
        const outsider = await fixture.addMember(orgId, "athlete");

        expect(await repo.postMessage(orgId, eventId, outsider, "Hola", NOW)).toEqual({
          ok: false,
          reason: "forbidden",
        });
        expect(await repo.listMessages(orgId, eventId, outsider, null)).toEqual({
          ok: false,
          reason: "forbidden",
        });
      });
      it("answers not-found to someone who left the club, even with a row in the chat", async () => {
        const { fixture, repo, orgId, athleteId, eventId } = await newChat();
        await fixture.removeMembership(orgId, athleteId);

        expect(await repo.postMessage(orgId, eventId, athleteId, "Hola", NOW)).toEqual({
          ok: false,
          reason: "not-found",
        });
        expect(await repo.listMessages(orgId, eventId, athleteId, null)).toEqual({
          ok: false,
          reason: "not-found",
        });
      });
      it("answers not-found for an Event of another club or an unknown one", async () => {
        const { fixture, repo, eventId } = await newChat();
        const otherClub = await fixture.createClub();
        const otherManager = await fixture.addMember(otherClub, "manager");

        expect(await repo.postMessage(otherClub, eventId, otherManager, "Hola", NOW)).toEqual({
          ok: false,
          reason: "not-found",
        });
        expect(await repo.listMessages(otherClub, UNKNOWN_ID, otherManager, null)).toEqual({
          ok: false,
          reason: "not-found",
        });
      });
    });

    describe("deleteMessage", () => {
      it("lets a Manager delete: the message keeps its place without its text", async () => {
        const { repo, orgId, managerId, athleteId, eventId } = await newChat();
        const messageId = idOf(await repo.postMessage(orgId, eventId, athleteId, "Texto ofensivo", NOW));

        expect(await repo.deleteMessage(orgId, eventId, managerId, messageId, LATER)).toEqual({
          ok: true,
          changed: true,
        });
        expect(messagesOf(await repo.listMessages(orgId, eventId, athleteId, null))).toEqual([
          { id: messageId, authorId: athleteId, authorNick: "Runner", authorImage: null, body: null, createdAt: NOW, deleted: true },
        ]);
      });
      it("changes nothing the second time (a double click)", async () => {
        const { repo, orgId, managerId, eventId } = await newChat();
        const messageId = idOf(await repo.postMessage(orgId, eventId, managerId, "Hola", NOW));
        await repo.deleteMessage(orgId, eventId, managerId, messageId, LATER);

        expect(await repo.deleteMessage(orgId, eventId, managerId, messageId, LATER)).toEqual({
          ok: true,
          changed: false,
        });
      });
      it("lets a Manager delete in a cancelled Event", async () => {
        const { fixture, repo, orgId, managerId, eventId } = await newChat();
        const messageId = idOf(await repo.postMessage(orgId, eventId, managerId, "Hola", NOW));
        await fixture.cancelEvent(eventId);

        expect(await repo.deleteMessage(orgId, eventId, managerId, messageId, LATER)).toEqual({
          ok: true,
          changed: true,
        });
      });
      it("answers forbidden to an Athlete, even on their own message", async () => {
        const { repo, orgId, athleteId, eventId } = await newChat();
        const messageId = idOf(await repo.postMessage(orgId, eventId, athleteId, "Hola", NOW));

        expect(await repo.deleteMessage(orgId, eventId, athleteId, messageId, LATER)).toEqual({
          ok: false,
          reason: "forbidden",
        });
      });
      it("answers not-found for a message of another Event or an unknown one", async () => {
        const { fixture, repo, orgId, managerId, eventId } = await newChat();
        const otherEvent = await fixture.addEvent(orgId);
        const elsewhere = idOf(await repo.postMessage(orgId, otherEvent, managerId, "Hola", NOW));

        expect(await repo.deleteMessage(orgId, eventId, managerId, elsewhere, LATER)).toEqual({
          ok: false,
          reason: "not-found",
        });
        expect(await repo.deleteMessage(orgId, eventId, managerId, elsewhere + BigInt(1000), LATER)).toEqual({
          ok: false,
          reason: "not-found",
        });
      });
    });
  });
}
