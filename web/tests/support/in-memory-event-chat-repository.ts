import { randomUUID } from "node:crypto";
import type {
  ChatMessage,
  DeleteMessageResult,
  EventChatRepository,
  PostMessageResult,
  ReadChatResult,
} from "@/lib/events/chat-repository";
import { chatAccess, type ChatAccessFacts } from "@/lib/events/chat-access";

interface StoredMessage {
  id: bigint;
  eventId: string;
  authorId: string;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
}

// EventChatRepository for tests, without a database: no locks and no realtime
// notices. Same rules as the Prisma one: both run event-chat-repository-contract.ts
export class InMemoryEventChatRepository implements EventChatRepository {
  // Club role by "orgId/userId", like memberships
  private memberships = new Map<string, "manager" | "athlete">();
  private nicks = new Map<string, string | null>();
  private images = new Map<string, string | null>();
  private events = new Map<string, { orgId: string; cancelled: boolean }>();
  // Rows of each Event's chat by "eventId/userId", like conversation_participants
  private participants = new Map<string, { removedAt: Date | null }>();
  private messages: StoredMessage[] = [];
  // Like the bigserial of messages: grows, never reused
  private nextId = BigInt(1);

  // For the tests only: the fixture's setters
  addMember(orgId: string, role: "manager" | "athlete", nick: string | null, image: string | null = null): string {
    const id = randomUUID();
    this.memberships.set(`${orgId}/${id}`, role);
    this.nicks.set(id, nick);
    this.images.set(id, image);
    return id;
  }
  addEvent(orgId: string): string {
    const id = randomUUID();
    this.events.set(id, { orgId, cancelled: false });
    return id;
  }
  setChatParticipant(eventId: string, userId: string, removedAt: Date | null): void {
    this.participants.set(`${eventId}/${userId}`, { removedAt });
  }
  cancelEvent(eventId: string): void {
    const event = this.events.get(eventId);
    if (event) {
      event.cancelled = true;
    }
  }
  removeMembership(orgId: string, userId: string): void {
    this.memberships.delete(`${orgId}/${userId}`);
  }

  private facts(orgId: string, eventId: string, userId: string): ChatAccessFacts | null {
    const event = this.events.get(eventId);
    if (event === undefined || event.orgId !== orgId) {
      return null;
    }
    return {
      role: this.memberships.get(`${orgId}/${userId}`) ?? null,
      participant: this.participants.get(`${eventId}/${userId}`) ?? null,
      cancelled: event.cancelled,
    };
  }

  async listMessages(
    orgId: string,
    eventId: string,
    userId: string,
    afterId: bigint | null,
  ): Promise<ReadChatResult> {
    const facts = this.facts(orgId, eventId, userId);
    if (facts === null || facts.role === null) {
      return { ok: false, reason: "not-found" };
    }
    const access = chatAccess(facts);
    if (access === "none") {
      return { ok: false, reason: "forbidden" };
    }
    const messages: ChatMessage[] = this.messages
      .filter((message) => message.eventId === eventId && (afterId === null || message.id > afterId))
      .map((message) => ({
        id: message.id,
        authorId: message.authorId,
        authorNick: this.nicks.get(message.authorId) ?? null,
        authorImage: this.images.get(message.authorId) ?? null,
        body: message.deletedAt === null ? message.body : null,
        createdAt: message.createdAt,
        deleted: message.deletedAt !== null,
      }));
    return { ok: true, access, messages };
  }

  async postMessage(
    orgId: string,
    eventId: string,
    authorId: string,
    body: string,
    now: Date,
  ): Promise<PostMessageResult> {
    const facts = this.facts(orgId, eventId, authorId);
    if (facts === null || facts.role === null) {
      return { ok: false, reason: "not-found" };
    }
    const access = chatAccess(facts);
    if (access === "none") {
      return { ok: false, reason: "forbidden" };
    }
    if (access === "read") {
      return { ok: false, reason: facts.cancelled ? "cancelled" : "read-only" };
    }
    const id = this.nextId++;
    this.messages.push({ id, eventId, authorId, body, createdAt: now, deletedAt: null });
    return { ok: true, messageId: id };
  }

  async deleteMessage(
    orgId: string,
    eventId: string,
    actorId: string,
    messageId: bigint,
    now: Date,
  ): Promise<DeleteMessageResult> {
    const facts = this.facts(orgId, eventId, actorId);
    if (facts === null || facts.role === null) {
      return { ok: false, reason: "not-found" };
    }
    if (facts.role !== "manager") {
      return { ok: false, reason: "forbidden" };
    }
    const message = this.messages.find((stored) => stored.id === messageId && stored.eventId === eventId);
    if (message === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (message.deletedAt !== null) {
      return { ok: true, changed: false };
    }
    message.deletedAt = now;
    return { ok: true, changed: true };
  }
}
