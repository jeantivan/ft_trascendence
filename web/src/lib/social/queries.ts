import "server-only";
import { notFound } from "next/navigation";
import type { SerializedChatMessage } from "@/components/events/EventChat";
import { formatEventTime } from "@/components/events/format";
import { idSchema, normalizeId } from "@/lib/org/schemas";
import { requireAuth } from "@/lib/permissions/require-auth";
import {
  findDmOther,
  listAcceptedContacts,
  listDirectMessages,
  listGroupmates,
  listPendingRequests,
  splitDirectMessages,
  type AcceptedContact,
  type ContactListItem,
  type PastConversation,
} from "./contact-list-queries";
import { DM_TIMEZONE } from "./dm-time";
import { dmRepository } from "./prisma-dm-repository";
import { onlineContactIds } from "./online-contacts";

// Contact reads for Server Components (pages). Not a "use server" file: those exports would
// become public endpoints, and reads need none. "server-only" makes the build fail if a Client
// Component imports this module.

export interface ContactsPageData {
  contacts: AcceptedContact[];
  incoming: ContactListItem[];
  outgoing: ContactListItem[];
  groupmates: ContactListItem[];
  // Accepted Contacts online now who let it be seen (#371); PRESENCE_CHANNEL brings the changes
  onlineIds: string[];
  // Read-only DMs with messages: Contact deleted, or the other deleted their account
  pastConversations: PastConversation[];
}

// Everything /contacts lists (#157), always for the session's user: no id comes from outside.
// Any signed-in user; one in no club or no Group just gets empty lists
export async function getContactsPage(): Promise<ContactsPageData> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  const [accepted, { incoming, outgoing }, groupmates, onlineIds, dms] = await Promise.all([
    listAcceptedContacts(user.id),
    listPendingRequests(user.id),
    listGroupmates(user.id),
    onlineContactIds(user.id),
    listDirectMessages(user.id),
  ]);
  // Known limit (#238): separate reads, no transaction. A Contact deleted between them
  // may show once in the wrong list; the DM page checks access again on open
  const { contacts, past } = splitDirectMessages(accepted, dms);
  return { contacts, incoming, outgoing, groupmates, onlineIds, pastConversations: past };
}

export interface DmPageData {
  conversationId: string;
  access: "write" | "read";
  messages: SerializedChatMessage[];
  // Who reads the page, in lower case like authorId: "Denunciar" only on the others' messages (#442)
  viewerId: string;
  // The header: null if the other deleted their account ("Cuenta eliminada")
  other: ContactListItem | null;
  // [other.id] if they are an accepted Contact online who lets it be seen, else []: the
  // same start as /contacts (#371), and PRESENCE_CHANNEL brings the changes
  onlineIds: string[];
}

// For /contacts/[id] (#157). Only the two participants read a DM: anyone else gets the
// same 404, a Manager or an Admin too (#2), so nobody learns which DMs exist
export async function getDmPage(conversationId: string): Promise<DmPageData> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  const id = idSchema.safeParse(conversationId);
  if (!id.success) {
    notFound();
  }
  const result = await dmRepository.listMessages(id.data, user.id, null);
  if (!result.ok) {
    notFound();
  }
  // Known limit (#238): a second read. If the other deletes their account in between,
  // the header shows "Cuenta eliminada" one load early; nothing else changes
  const other = await findDmOther(id.data, user.id);
  // Only while they can write: a read-only DM is no longer a Contact, so no status (#2)
  let onlineIds: string[] = [];
  if (other !== null && result.access === "write") {
    const online = await onlineContactIds(user.id);
    onlineIds = online.filter((contactId) => contactId === other.id);
  }
  return {
    conversationId: id.data,
    access: result.access,
    messages: result.messages.map((message) => ({
      ...message,
      // JSON has no BigInt nor Date: strings, as the Event chat
      id: message.id.toString(),
      createdAt: message.createdAt.toISOString(),
      createdAtLabel: formatEventTime(message.createdAt, DM_TIMEZONE),
    })),
    viewerId: normalizeId(user.id),
    // Read-only: no longer a Contact, so the silhouette, as in Conversaciones anteriores
    other: other !== null && result.access === "read" ? { ...other, image: null } : other,
    onlineIds,
  };
}
