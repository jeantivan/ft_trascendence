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
