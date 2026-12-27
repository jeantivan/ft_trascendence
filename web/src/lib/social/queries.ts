import "server-only";
import { requireAuth } from "@/lib/permissions/require-auth";
import {
  listAcceptedContacts,
  listGroupmates,
  listPendingRequests,
  type ContactListItem,
} from "./contact-list-queries";
import { onlineContactIds } from "./online-contacts";

// Contact reads for Server Components (pages). Not a "use server" file: those exports would
// become public endpoints, and reads need none. "server-only" makes the build fail if a Client
// Component imports this module.

export interface ContactsPageData {
  contacts: ContactListItem[];
  incoming: ContactListItem[];
  outgoing: ContactListItem[];
  groupmates: ContactListItem[];
  // Accepted Contacts online now who let it be seen (#371); PRESENCE_CHANNEL brings the changes
  onlineIds: string[];
}

// Everything /contacts lists (#157), always for the session's user: no id comes from outside.
// Any signed-in user; one in no club or no Group just gets empty lists
export async function getContactsPage(): Promise<ContactsPageData> {
  // Outside try/catch: it redirects by throwing
  const user = await requireAuth();
  const [contacts, { incoming, outgoing }, groupmates, onlineIds] = await Promise.all([
    listAcceptedContacts(user.id),
    listPendingRequests(user.id),
    listGroupmates(user.id),
    onlineContactIds(user.id),
  ]);
  return { contacts, incoming, outgoing, groupmates, onlineIds };
}
