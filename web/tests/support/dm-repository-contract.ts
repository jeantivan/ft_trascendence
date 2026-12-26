import { describe, expect, it } from "vitest";
import type { DmRepository, ReadDmResult } from "@/lib/social/dm-repository";

// A valid id that no conversation has
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333337";
const REMOVED_AT = new Date("2030-01-01T10:00:00.000Z");
const NOW = new Date("2030-01-02T10:00:00.000Z");

// What each implementation gives the contract: the repository, and a way to put in
// it what the interface cannot create (users, Contacts, DMs and messages are made
// by other modules: ContactRepository opens the DM, #155 PR 3 posts the messages)
export interface DmFixture {
  repo: DmRepository;
  addUser(nick?: string, image?: string | null): Promise<string>;
  // A kind "dm" conversation with both as participants, removedAt null
  createDm(u1: string, u2: string): Promise<string>;
  // What deleteAccepted does to one participant's row
  setRemovedAt(conversationId: string, userId: string, removedAt: Date): Promise<void>;
  addAcceptedContact(u1: string, u2: string): Promise<void>;
  // Messages are stored in the order they are added, each with a bigger id
  addMessage(conversationId: string, authorId: string, body: string): Promise<bigint>;
  // Sets deletedAt, as the Admin does through a report (#105)
  deleteMessage(messageId: bigint): Promise<void>;
  // The chat of an Event (kind "event") with this user as a participant
  createEventChat(userId: string): Promise<string>;
  // Deletes the account: its participant rows and its Contacts go with it (cascade)
  deleteUser(userId: string): Promise<void>;
}

function readable(result: ReadDmResult) {
  if (!result.ok) {
    throw new Error(`expected the DM to be readable, got ${result.reason}`);
  }
  return result;
}

export function runDmRepositoryContract(name: string, setup: () => DmFixture) {
  describe(`DmRepository contract (${name})`, () => {
    // Two Contacts with their DM, as accepting the Contact leaves them
    async function newDm() {
      const fixture = setup();
      const ana = await fixture.addUser("Ana", "/api/files/ana-avatar");
      const bea = await fixture.addUser("Bea");
      await fixture.addAcceptedContact(ana, bea);
      const dmId = await fixture.createDm(ana, bea);
      return { fixture, repo: fixture.repo, ana, bea, dmId };
    }

    it("lists the messages oldest first, with the author's nick, and lets Contacts write", async () => {
      const { fixture, repo, ana, bea, dmId } = await newDm();
      await fixture.addMessage(dmId, ana, "hola");
      await fixture.addMessage(dmId, bea, "qué tal");

      const result = readable(await repo.listMessages(dmId, bea, null));

      expect(result.access).toBe("write");
      expect(result.messages.map((m) => [m.authorNick, m.authorImage, m.body])).toEqual([
        ["Ana", "/api/files/ana-avatar", "hola"],
        ["Bea", null, "qué tal"],
      ]);
    });

    it("is read only after the Contact is deleted (removedAt set)", async () => {
      const { fixture, repo, bea, dmId } = await newDm();
      await fixture.setRemovedAt(dmId, bea, REMOVED_AT);

      expect(readable(await repo.listMessages(dmId, bea, null)).access).toBe("read");
    });

    it("is read only when they are no longer Contacts, even with removedAt null", async () => {
      const fixture = setup();
      const ana = await fixture.addUser();
      const bea = await fixture.addUser();
      // No Contact row: as when the other deleted their account
      const dmId = await fixture.createDm(ana, bea);

      expect(readable(await fixture.repo.listMessages(dmId, ana, null)).access).toBe("read");
    });

    it("is not-found for anyone who is not one of the two", async () => {
      const { fixture, repo, dmId } = await newDm();
      const outsider = await fixture.addUser();

      await expect(repo.listMessages(dmId, outsider, null)).resolves.toEqual({ ok: false, reason: "not-found" });
    });

    it("is not-found for an id no conversation has", async () => {
      const { repo, ana } = await newDm();

      await expect(repo.listMessages(UNKNOWN_ID, ana, null)).resolves.toEqual({ ok: false, reason: "not-found" });
    });

    it("is not-found for an Event chat, even for its participants", async () => {
      const fixture = setup();
      const ana = await fixture.addUser();
      const chatId = await fixture.createEventChat(ana);

      await expect(fixture.repo.listMessages(chatId, ana, null)).resolves.toEqual({
        ok: false,
        reason: "not-found",
      });
    });

    it("with afterId lists only the later messages", async () => {
      const { fixture, repo, ana, dmId } = await newDm();
      const first = await fixture.addMessage(dmId, ana, "uno");
      await fixture.addMessage(dmId, ana, "dos");

      const result = readable(await repo.listMessages(dmId, ana, first));

      expect(result.messages.map((m) => m.body)).toEqual(["dos"]);
    });

    it("lists a deleted message in its place, without its text", async () => {
      const { fixture, repo, ana, dmId } = await newDm();
      const messageId = await fixture.addMessage(dmId, ana, "algo feo");
      await fixture.deleteMessage(messageId);

      const [message] = readable(await repo.listMessages(dmId, ana, null)).messages;

      expect(message).toMatchObject({ id: messageId, body: null, deleted: true });
    });

    it("posts a message from one Contact that the other then reads", async () => {
      const { repo, ana, bea, dmId } = await newDm();

      const posted = await repo.postMessage(dmId, ana, "hola", NOW);

      if (!posted.ok) {
        throw new Error(`expected the post to succeed, got ${posted.reason}`);
      }
      const [message] = readable(await repo.listMessages(dmId, bea, null)).messages;
      expect(message).toMatchObject({ id: posted.messageId, authorId: ana, body: "hola", createdAt: NOW });
    });

    it("is read-only after the Contact is deleted (removedAt set), and writes nothing", async () => {
      const { fixture, repo, bea, dmId } = await newDm();
      await fixture.setRemovedAt(dmId, bea, REMOVED_AT);

      await expect(repo.postMessage(dmId, bea, "sigo aquí", NOW)).resolves.toEqual({
        ok: false,
        reason: "read-only",
      });
      expect(readable(await repo.listMessages(dmId, bea, null)).messages).toEqual([]);
    });

    it("is read-only when they are no longer Contacts, even with removedAt null", async () => {
      const fixture = setup();
      const ana = await fixture.addUser();
      const bea = await fixture.addUser();
      const dmId = await fixture.createDm(ana, bea);

      await expect(fixture.repo.postMessage(dmId, ana, "hola", NOW)).resolves.toEqual({
        ok: false,
        reason: "read-only",
      });
    });

    // The DM keeps one participant, and no Contact row is left (note of #417)
    it("is read only, and refuses a post, after the other deletes their account", async () => {
      const { fixture, repo, ana, bea, dmId } = await newDm();
      await fixture.addMessage(dmId, bea, "adiós");
      await fixture.deleteUser(bea);

      const result = readable(await repo.listMessages(dmId, ana, null));
      expect(result.access).toBe("read");
      expect(result.messages.map((m) => m.body)).toEqual(["adiós"]);
      await expect(repo.postMessage(dmId, ana, "¿sigues ahí?", NOW)).resolves.toEqual({
        ok: false,
        reason: "read-only",
      });
    });

    it("is not-found to post for anyone who is not one of the two, or in an Event chat", async () => {
      const { fixture, repo, dmId } = await newDm();
      const outsider = await fixture.addUser();
      const chatId = await fixture.createEventChat(outsider);

      await expect(repo.postMessage(dmId, outsider, "hola", NOW)).resolves.toEqual({ ok: false, reason: "not-found" });
      await expect(repo.postMessage(chatId, outsider, "hola", NOW)).resolves.toEqual({ ok: false, reason: "not-found" });
    });
  });
}
