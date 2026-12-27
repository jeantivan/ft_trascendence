import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeId } from "@/lib/org/schemas";
import { prisma } from "@/lib/prisma";

// One person in a list of /contacts (#157). image is safe to show: Contacts,
// requesters and groupmates may all see each other's avatar (#23)
export interface ContactListItem {
  id: string;
  nick: string | null;
  image: string | null;
}

const PERSON = { select: { id: true, nick: true, image: true } } as const;

// The accepted Contacts of userId. Callers must check the session first.
// A pair is stored once (userA < userB), so userId may be on either side
export async function listAcceptedContacts(
  userId: string,
  db: PrismaClient = prisma,
): Promise<ContactListItem[]> {
  const me = normalizeId(userId);
  const rows = await db.contact.findMany({
    where: { status: "accepted", OR: [{ userA: me }, { userB: me }] },
    select: { userA: true, a: PERSON, b: PERSON },
  });
  const people = rows.map((row) => otherSide(row, me));
  return people.sort(compareByNick);
}

// The pending requests of userId, split by who asked. Callers must check the session first
export interface PendingRequests {
  // Sent to userId: accept or reject
  incoming: ContactListItem[];
  // Sent by userId: cancel
  outgoing: ContactListItem[];
}

export async function listPendingRequests(
  userId: string,
  db: PrismaClient = prisma,
): Promise<PendingRequests> {
  const me = normalizeId(userId);
  const rows = await db.contact.findMany({
    where: { status: "pending", OR: [{ userA: me }, { userB: me }] },
    select: { userA: true, requestedBy: true, a: PERSON, b: PERSON },
  });
  const incoming: ContactListItem[] = [];
  const outgoing: ContactListItem[] = [];
  for (const row of rows) {
    if (row.requestedBy === me) {
      outgoing.push(otherSide(row, me));
    } else {
      incoming.push(otherSide(row, me));
    }
  }
  return { incoming: incoming.sort(compareByNick), outgoing: outgoing.sort(compareByNick) };
}

// Whom userId can send a request to: members of a Group they share (the same rule
// as ContactService.request), minus userId and anyone who already has a row with
// them (accepted or pending). Callers must check the session first.
// Known limit (#238): two reads, no transaction. A request made between them still
// lists that person; their button then answers "ya existe", nothing is lost
export async function listGroupmates(
  userId: string,
  db: PrismaClient = prisma,
): Promise<ContactListItem[]> {
  const me = normalizeId(userId);
  const existing = await db.contact.findMany({
    where: { OR: [{ userA: me }, { userB: me }] },
    select: { userA: true, userB: true },
  });
  const excluded = [me];
  for (const row of existing) {
    excluded.push(row.userA === me ? row.userB : row.userA);
  }
  const rows = await db.groupMember.findMany({
    where: { userId: { notIn: excluded }, group: { members: { some: { userId: me } } } },
    // Two shared Groups would list the same person twice
    distinct: ["userId"],
    select: { user: PERSON },
  });
  const people = rows.map((row) => row.user);
  return people.sort(compareByNick);
}

// One DM of userId (#157). other: null if that person deleted their account
// (their participant row went with it, by cascade)
export interface DirectMessageItem {
  conversationId: string;
  other: ContactListItem | null;
  // False for a DM nobody has written in yet
  hasMessages: boolean;
}

// Every DM userId is a participant of, so may read (dmAccess): those with an
// accepted Contact and those left read-only. Callers must check the session first
export async function listDirectMessages(
  userId: string,
  db: PrismaClient = prisma,
): Promise<DirectMessageItem[]> {
  const me = normalizeId(userId);
  const rows = await db.conversation.findMany({
    where: { kind: "dm", participants: { some: { userId: me } } },
    select: {
      id: true,
      participants: { where: { userId: { not: me } }, select: { user: PERSON } },
      // One row is enough to know whether there is any
      messages: { select: { id: true }, take: 1 },
    },
  });
  return rows.map((row) => ({
    conversationId: row.id,
    other: row.participants.length > 0 ? row.participants[0].user : null,
    hasMessages: row.messages.length > 0,
  }));
}

// The other participant of a DM, for the header of its page (#157); null if they
// deleted their account. Callers must check access first (dmRepository.listMessages)
export async function findDmOther(
  conversationId: string,
  userId: string,
  db: PrismaClient = prisma,
): Promise<ContactListItem | null> {
  const me = normalizeId(userId);
  const row = await db.conversationParticipant.findFirst({
    where: { conversationId, userId: { not: me } },
    select: { user: PERSON },
  });
  return row?.user ?? null;
}

// An accepted Contact with the id of their DM, for the link to /contacts/[id].
// null only if the data has no DM for the pair (accepting always opens one)
export interface AcceptedContact extends ContactListItem {
  conversationId: string | null;
}

// A read-only DM: the Contact was deleted, or the other deleted their account (other null)
export interface PastConversation {
  conversationId: string;
  other: ContactListItem | null;
}

// Joins the two lists of /contacts: each accepted Contact gets their DM, and the
// DMs with messages of anyone who is no longer one become past conversations.
// Their image goes as null (the silhouette): /api/files only shows an avatar to
// Contacts and clubmates (#23), so the photo could come out broken
export function splitDirectMessages(
  contacts: ContactListItem[],
  dms: DirectMessageItem[],
): { contacts: AcceptedContact[]; past: PastConversation[] } {
  const dmByOtherId = new Map<string, string>();
  for (const dm of dms) {
    if (dm.other !== null) {
      dmByOtherId.set(dm.other.id, dm.conversationId);
    }
  }
  const contactIds = new Set(contacts.map((contact) => contact.id));
  const past: PastConversation[] = [];
  for (const dm of dms) {
    if (!dm.hasMessages) continue;
    if (dm.other === null) {
      past.push({ conversationId: dm.conversationId, other: null });
    } else if (!contactIds.has(dm.other.id)) {
      past.push({ conversationId: dm.conversationId, other: { ...dm.other, image: null } });
    }
  }
  return {
    contacts: contacts.map((contact) => ({ ...contact, conversationId: dmByOtherId.get(contact.id) ?? null })),
    past: past.sort(comparePast),
  };
}

// By nick, as the other lists; a deleted account ("Cuenta eliminada") goes last
function comparePast(x: PastConversation, y: PastConversation): number {
  if (x.other === null) return y.other === null ? 0 : 1;
  if (y.other === null) return -1;
  return compareByNick(x.other, y.other);
}

// A pair is one row, so the other person is whichever side is not me
function otherSide(
  row: { userA: string; a: ContactListItem; b: ContactListItem },
  me: string,
): ContactListItem {
  return row.userA === me ? row.b : row.a;
}

// Alphabetical; a user without a nick goes last
function compareByNick(x: ContactListItem, y: ContactListItem): number {
  if (x.nick === null) return y.nick === null ? 0 : 1;
  if (y.nick === null) return -1;
  return x.nick.localeCompare(y.nick, "es");
}
