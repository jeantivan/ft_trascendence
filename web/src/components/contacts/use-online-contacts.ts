"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useOptionalNotifications } from "@/components/notifications/NotificationsProvider";
import { PRESENCE_CHANNEL } from "@/lib/realtime/channels";

// Live changes since the server's list. base is that list: after router.refresh() the server
// sends a new array, base no longer matches and the old changes are dropped (as LiveAttendeesCount)
type LiveChanges = { base: string[]; online: Map<string, boolean> };

/**
 * Which accepted Contacts are online (#371). Starts with the server's onlineContactIds and follows
 * PRESENCE_CHANNEL on the one SSE stream of the layout (#326). On "resync" it asks the server
 * again, so nothing that happened while the stream was down is missed.
 */
export function useOnlineContacts(initialIds: string[]): (userId: string) => boolean {
  const router = useRouter();
  const notifications = useOptionalNotifications();
  const [changes, setChanges] = useState<LiveChanges | null>(null);
  const live = changes !== null && changes.base === initialIds ? changes.online : null;

  useEffect(() => {
    if (!notifications) return;
    const stopPresence = notifications.subscribe(PRESENCE_CHANNEL, (raw) => {
      try {
        const data = JSON.parse(raw) as { userId?: unknown; online?: unknown };
        if (typeof data.userId !== "string" || typeof data.online !== "boolean") return;
        const { userId, online } = data;
        setChanges((previous) => {
          // Copy, never change the old Map: React compares the reference to know it changed
          const next = new Map(previous !== null && previous.base === initialIds ? previous.online : []);
          next.set(userId.toLowerCase(), online);
          return { base: initialIds, online: next };
        });
      } catch {
        // Ignore malformed SSE payloads
      }
    });
    // Only "resync" (a reconnection), as LiveAttendeesCount: the first "open" comes right after
    // the server rendered the page, so there is nothing new to ask
    const stopResync = notifications.subscribe("resync", () => router.refresh());
    return () => {
      stopPresence();
      stopResync();
    };
  }, [notifications, initialIds, router]);

  return useCallback(
    (userId: string) => {
      const id = userId.toLowerCase();
      const change = live?.get(id);
      return change ?? initialIds.includes(id);
    },
    [live, initialIds],
  );
}
