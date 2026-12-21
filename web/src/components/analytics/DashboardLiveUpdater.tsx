"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useOptionalNotifications } from "@/components/notifications/NotificationsProvider";
import { Badge } from "@/components/ui/Badge";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";

const REFRESH_DEBOUNCE_MS = 200;
const SYNCING_INDICATOR_MS = 1500;

function sameId(candidate: unknown, expected: string): boolean {
  return (
    typeof candidate === "string" &&
    candidate.trim().toLowerCase() === expected.trim().toLowerCase()
  );
}

function parsePayload(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Known limit (#238): club membership joins/leaves while /dashboard is open are reflected
// on the next refresh/navigation; no membership SSE channel is added in #441.
function DashboardLiveSubscriber({
  orgId,
  athleteId,
  subscribe,
}: {
  orgId: string;
  athleteId: string;
  subscribe: (channel: string, listener: (data: string) => void) => () => void;
}) {
  const router = useRouter();
  const routerRef = useRef(router);
  const hasOpenedOnceRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentKey = `${orgId}:${athleteId}`;
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const isUpdating = updatingKey === currentKey;

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    function clearTimers() {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
    }

    function scheduleRefresh() {
      setUpdatingKey(currentKey);
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        routerRef.current.refresh();
        statusTimerRef.current = setTimeout(() => {
          statusTimerRef.current = null;
          setUpdatingKey(null);
        }, SYNCING_INDICATOR_MS);
      }, REFRESH_DEBOUNCE_MS);
    }

    const unsubAnalytics = subscribe(ANALYTICS_UPDATED_CHANNEL, (raw) => {
      const data = parsePayload(raw);
      if (!data) return;
      if (sameId(data.orgId, orgId) && sameId(data.athleteId, athleteId)) {
        scheduleRefresh();
      }
    });

    const unsubConsent = subscribe(HEALTH_CONSENT_UPDATED_CHANNEL, (raw) => {
      const data = parsePayload(raw);
      if (!data) return;
      if (sameId(data.athleteId, athleteId)) {
        scheduleRefresh();
      }
    });

    const unsubResync = subscribe("resync", () => {
      scheduleRefresh();
    });

    const unsubOpen = subscribe("open", () => {
      if (!hasOpenedOnceRef.current) {
        hasOpenedOnceRef.current = true;
        return;
      }
      scheduleRefresh();
    });

    return () => {
      unsubAnalytics();
      unsubConsent();
      unsubResync();
      unsubOpen();
      clearTimers();
    };
  }, [subscribe, orgId, athleteId, currentKey]);

  return (
    <Badge
      variant={isUpdating ? "info" : "neutral"}
      aria-live="polite"
      aria-atomic="true"
      className="gap-1.5"
    >
      <span
        aria-hidden="true"
        className={
          isUpdating
            ? "h-1.5 w-1.5 rounded-full bg-session-rodaje animate-pulse"
            : "h-1.5 w-1.5 rounded-full bg-rpe-low"
        }
      />
      {isUpdating ? "Actualizando…" : "En vivo"}
    </Badge>
  );
}

/**
 * Subscribes `/dashboard` to the shared SSE stream (`NotificationsProvider`) and refreshes
 * server-rendered metrics when matching analytics or health consent events arrive (#441).
 */
export function DashboardLiveUpdater({
  orgId,
  athleteId,
}: {
  orgId: string;
  athleteId: string;
}) {
  const notifications = useOptionalNotifications();
  if (!notifications) {
    return null;
  }

  return (
    <DashboardLiveSubscriber
      orgId={orgId}
      athleteId={athleteId}
      subscribe={notifications.subscribe}
    />
  );
}
