"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useOptionalNotifications } from "@/components/notifications/NotificationsProvider";
import { Icon } from "@/components/ui/Icon";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { attendeesLabel } from "./format";

// Mounted only when NotificationsProvider is present, so isolated card tests without
// the Next.js App Router never invoke useRouter()
function LiveAttendeesResync({
  subscribe,
  onResync,
}: {
  subscribe: (channel: string, listener: (data: string) => void) => () => void;
  onResync: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    return subscribe("resync", () => {
      onResync();
      router.refresh();
    });
  }, [subscribe, onResync, router]);

  return null;
}

// Live approved Spot Request count for an Event (#338): starts with the SSR count and
// updates via the shared SSE stream when event_attendees_updated arrives
export function LiveAttendeesCount({ eventId, initialCount }: { eventId: string; initialCount: number }) {
  const [sseCount, setSseCount] = useState<{ base: number; value: number } | null>(null);
  const clearSseCount = useCallback(() => setSseCount(null), []);
  const notifications = useOptionalNotifications();
  const count = sseCount !== null && sseCount.base === initialCount ? sseCount.value : initialCount;

  useEffect(() => {
    if (!notifications) return;
    return notifications.subscribe(EVENT_ATTENDEES_CHANNEL, (raw) => {
      try {
        const data = JSON.parse(raw) as { eventId?: string; approvedCount?: number };
        if (data.eventId?.toLowerCase() === eventId.toLowerCase() && typeof data.approvedCount === "number") {
          setSseCount({ base: initialCount, value: data.approvedCount });
        }
      } catch {
        // Ignore malformed SSE payloads
      }
    });
  }, [notifications, eventId, initialCount]);

  return (
    <p className="flex items-center gap-2 font-heading text-body-sm text-text-secondary tabular-nums">
      {notifications && (
        <LiveAttendeesResync subscribe={notifications.subscribe} onResync={clearSseCount} />
      )}
      <Icon name="groups" size={16} className="text-session-fartlek" />
      {attendeesLabel(count)}
    </p>
  );
}
