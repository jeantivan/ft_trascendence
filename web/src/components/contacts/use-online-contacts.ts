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
 * PRESENCE_CHANNEL on the one SSE stream of the layout (#326). It asks the server again on mount,
 * on "open" and on "resync", so no change made while it was not listening is missed.
 */
export function useOnlineContacts(initialIds: string[]): (userId: string) => boolean {
  const router = useRouter();
  const notifications = useOptionalNotifications();
  const [changes, setChanges] = useState<LiveChanges | null>(null);
  const live = changes !== null && changes.base === initialIds ? changes.online : null;

  useEffect(() => {
    if (!notifications) return;
    // Known limit (#238, Rebeca's review on #466): if a Contact changes status while a
    // router.refresh() answer is on its way, that answer was read before the change and is
    // a new base, so it drops the live change. The status stays wrong until that Contact's
    // next change or a reload. Not fixed: two independent events at the same instant
    // (2 of 14 tries looking for that instant on purpose)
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
    // "open" too, not only "resync" (Rebeca's review on #466): a change made between the server's
    // answer and the opening of the stream reaches nobody, so ask again once the stream is up
    const refresh = () => router.refresh();
    const stopOpen = notifications.subscribe("open", refresh);
    const stopResync = notifications.subscribe("resync", refresh);
    return () => {
      stopPresence();
      stopOpen();
      stopResync();
    };
  }, [notifications, initialIds, router]);

  // On mount: coming back with the browser's Back button, Next.js shows the page it kept, with an
  // old onlineIds, and this component starts without the live changes it had (#466)
  useEffect(() => {
    router.refresh();
  }, [router]);

  return useCallback(
    (userId: string) => {
      const id = userId.toLowerCase();
      const change = live?.get(id);
      return change ?? initialIds.includes(id);
    },
    [live, initialIds],
  );
}
