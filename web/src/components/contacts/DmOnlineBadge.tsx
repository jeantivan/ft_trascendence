"use client";

import { OnlineBadge } from "./OnlineBadge";
import { useOnlineContacts } from "./use-online-contacts";

/**
 * "En línea" in the DM header (#157, #371): the same live status as the Contactos list.
 * A Client Component of its own so the rest of the page stays on the server.
 */
export function DmOnlineBadge({ userId, onlineIds }: { userId: string; onlineIds: string[] }) {
  const isOnline = useOnlineContacts(onlineIds);
  return <OnlineBadge online={isOnline(userId)} />;
}
