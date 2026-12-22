import { prisma } from "@/lib/prisma";
import { isOnline } from "@/lib/realtime/presence";

// Ids of the user's accepted Contacts who are online now and let it be seen (#370, matrix
// #2): the status /contacts starts with (#371); PRESENCE_CHANNEL brings the changes.
// Whoever is missing here is offline or hides it, and the caller cannot tell which.
// userId is always the session's user: nobody asks for someone else's Contacts
export async function onlineContactIds(userId: string): Promise<string[]> {
  const visible = { showOnline: true, blockedAt: null };
  const contacts = await prisma.contact.findMany({
    where: {
      status: "accepted",
      OR: [
        { userA: userId, b: visible },
        { userB: userId, a: visible },
      ],
    },
    select: { userA: true, userB: true },
  });
  return contacts
    .map((contact) => (contact.userA === userId ? contact.userB : contact.userA))
    .filter(isOnline);
}
