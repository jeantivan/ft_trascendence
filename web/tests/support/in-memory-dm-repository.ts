import { randomUUID } from "node:crypto";
import { normalizeId } from "@/lib/org/schemas";
import { orderedPair } from "@/lib/social/contact-pair";
import { dmAccess, type DmAccess } from "@/lib/social/dm-access";
import type { DmMessage, DmRepository, PostDmResult, ReadDmResult } from "@/lib/social/dm-repository";

type Participant = { conversationId: string; userId: string; removedAt: Date | null };
type StoredMessage = {
  id: bigint;
  conversationId: string;
  authorId: string;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
};

// DmRepository for tests, without a database. Same rules as the Prisma one: both
// run the same contract (dm-repository-contract.ts)
export class InMemoryDmRepository implements DmRepository {
  private nicks = new Map<string, string | null>();
  private images = new Map<string, string | null>();
  // Conversation id -> kind
  private conversations = new Map<string, "dm" | "event">();
  private participants: Participant[] = [];
  // "userA/userB" of accepted Contacts, the pair ordered
  private acceptedContacts = new Set<string>();
  private messages: StoredMessage[] = [];
  // Like the bigserial of messages: each new message gets a bigger id
  private nextMessageId = BigInt(1);

  async listMessages(conversationId: string, userId: string, afterId: bigint | null): Promise<ReadDmResult> {
    const access = this.access(conversationId, userId);
    if (access === "none") {
      return { ok: false, reason: "not-found" };
    }
    const messages: DmMessage[] = [];
    for (const m of this.messages) {
      if (m.conversationId !== conversationId || (afterId !== null && m.id <= afterId)) {
        continue;
      }
      messages.push({
        id: m.id,
        authorId: m.authorId,
        authorNick: this.nicks.get(m.authorId) ?? null,
        authorImage: this.images.get(m.authorId) ?? null,
        body: m.deletedAt === null ? m.body : null,
        createdAt: m.createdAt,
        deleted: m.deletedAt !== null,
      });
    }
    // Already oldest first: addMessage gives each message a bigger id
    return { ok: true, access, messages };
  }

  async postMessage(conversationId: string, authorId: string, body: string, now: Date): Promise<PostDmResult> {
    const access = this.access(conversationId, authorId);
    if (access === "none") {
      return { ok: false, reason: "not-found" };
    }
    if (access === "read") {
      return { ok: false, reason: "read-only" };
    }
    const messageId = this.storeMessage(conversationId, authorId, body, now);
    return { ok: true, messageId };
  }

  // What dmAccess needs, read from the stored rows. Not a DM: "none", as for a stranger
  private access(conversationId: string, userId: string): DmAccess {
    const me = normalizeId(userId);
    if (this.conversations.get(conversationId) !== "dm") {
      return "none";
    }
    let participant: Participant | null = null;
    let otherId: string | null = null;
    for (const p of this.participants) {
      if (p.conversationId !== conversationId) {
        continue;
      }
      if (p.userId === me) {
        participant = p;
      } else {
        otherId = p.userId;
      }
    }
    // No other row: the other deleted their account, so the Contact is gone too
    const contactAccepted = otherId !== null && this.isAcceptedContact(me, otherId);
    return dmAccess({ participant, contactAccepted });
  }

  // Both postMessage and addMessage store through here, so ids keep growing
  private storeMessage(conversationId: string, authorId: string, body: string, createdAt: Date): bigint {
    const id = this.nextMessageId;
    this.nextMessageId = this.nextMessageId + BigInt(1);
    this.messages.push({ id, conversationId, authorId: normalizeId(authorId), body, createdAt, deletedAt: null });
    return id;
  }

  private isAcceptedContact(u1: string, u2: string): boolean {
    const { userA, userB } = orderedPair(u1, u2);
    return this.acceptedContacts.has(`${userA}/${userB}`);
  }

  // ----- Only for the tests: what the database would already hold -----

  addUser(nick: string | null, image: string | null = null): string {
    const id = randomUUID();
    this.nicks.set(id, nick);
    this.images.set(id, image);
    return id;
  }

  createConversation(kind: "dm" | "event", userIds: string[]): string {
    const conversationId = randomUUID();
    this.conversations.set(conversationId, kind);
    for (const userId of userIds) {
      this.participants.push({ conversationId, userId: normalizeId(userId), removedAt: null });
    }
    return conversationId;
  }

  setRemovedAt(conversationId: string, userId: string, removedAt: Date): void {
    for (const p of this.participants) {
      if (p.conversationId === conversationId && p.userId === normalizeId(userId)) {
        p.removedAt = removedAt;
      }
    }
  }

  addAcceptedContact(u1: string, u2: string): void {
    const { userA, userB } = orderedPair(u1, u2);
    this.acceptedContacts.add(`${userA}/${userB}`);
  }

  // Without the access check: the contract uses it to set up a DM's history
  addMessage(conversationId: string, authorId: string, body: string): bigint {
    return this.storeMessage(conversationId, authorId, body, new Date());
  }

  // What the cascade does in Postgres: its participant rows and its Contacts go.
  // Its messages stay, as with SET NULL on author_id; the contract does not look at the author
  deleteUser(userId: string): void {
    const id = normalizeId(userId);
    this.participants = this.participants.filter((p) => p.userId !== id);
    for (const pair of [...this.acceptedContacts]) {
      if (pair.split("/").includes(id)) {
        this.acceptedContacts.delete(pair);
      }
    }
    this.nicks.delete(id);
  }

  deleteMessage(messageId: bigint): void {
    for (const message of this.messages) {
      if (message.id === messageId) {
        message.deletedAt = new Date();
      }
    }
  }
}
