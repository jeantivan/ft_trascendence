import type { ChatMessage } from "@/lib/events/chat-repository";

// A DM message looks the same as an Event chat one, so #157 draws both alike
export type DmMessage = ChatMessage;

export type ReadDmResult =
  | { ok: true; access: "write" | "read"; messages: DmMessage[] }
  // not-found: no such DM, or the reader is not one of its two participants
  // (a Manager or an Admin too): the same 404, so nobody learns which DMs exist
  | { ok: false; reason: "not-found" };

export type PostDmResult =
  | { ok: true; messageId: bigint }
  // not-found: as in ReadDmResult (404). read-only: one of the two, but they are no
  // longer Contacts: the history stays readable, nothing new is sent (403, row 21 of #238)
  | { ok: false; reason: "not-found" | "read-only" };

// The DMs of #155. Who may do what is dmAccess (dm-access.ts)
export interface DmRepository {
  // Checks access and writes the message in one transaction, so a Contact deleted
  // at the same moment either finishes before (read-only) or waits (rule 4 of #238).
  // The body comes already checked by the Server Action
  postMessage(conversationId: string, authorId: string, body: string, now: Date): Promise<PostDmResult>;
  // Oldest first, by id. afterId: only the messages after it, what a tab asks for
  // when a DM notice arrives. Only conversations of kind "dm": an Event chat id is
  // not-found here, even for its participants (that chat has its own club rules).
  // Known limit: no pagination, like the Event chat; a DM of the demo is short
  listMessages(conversationId: string, userId: string, afterId: bigint | null): Promise<ReadDmResult>;
}
