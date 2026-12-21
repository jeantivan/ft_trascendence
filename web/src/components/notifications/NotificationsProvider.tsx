"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ANALYTICS_UPDATED_CHANNEL,
  EVENT_ATTENDEES_CHANNEL,
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";

// message_withdrawn (#402): when and where the message was sent, never its body.
// eventTitle is null in a DM and once the user has left the Event's club
export type NotificationDetail = {
  sentAt: string;
  chat: "dm" | "event";
  eventTitle: string | null;
};

// One item of GET /api/notifications in JSON: id as a string (JSON has no BigInt), dates as ISO strings
export type NotificationItem = {
  id: string;
  type: string;
  payload: unknown;
  readAt: string | null;
  createdAt: string;
  // null for the other types, and when the message no longer exists
  detail: NotificationDetail | null;
};

type NotificationsState = {
  notifications: NotificationItem[];
  unreadCount: number;
};

type SseListener = (data: string) => void;

// What useNotifications gives: the state plus the action that changes it, and subscribe()
// so other components (EventChat, live attendee counts) share the same EventSource (#338)
type NotificationsContextValue = {
  notifications: NotificationItem[];
  unreadCount: number;
  markRead: (id: string) => Promise<void>;
  subscribe: (channel: string, listener: SseListener) => () => void;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

// One SSE stream per tab (ADR 0001), shared by the sidebar, the mobile menu and /notifications (#326)
export function NotificationsProvider({ children }: { children: ReactNode }) {
  // List and count in one state, so they always change together
  const [state, setState] = useState<NotificationsState>({ notifications: [], unreadCount: 0 });
  // Map of channel -> Set of listeners kept in a ref: adding/removing a subscriber does not
  // re-render the provider or reopen the EventSource (#338)
  const listenersRef = useRef<Map<string, Set<SseListener>>>(new Map());

  const subscribe = useCallback((channel: string, listener: SseListener) => {
    let channelListeners = listenersRef.current.get(channel);
    if (!channelListeners) {
      channelListeners = new Set();
      listenersRef.current.set(channel, channelListeners);
    }
    channelListeners.add(listener);
    return () => {
      channelListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    // Ids of the last list received. The listeners are created once, so reading `state` there
    // would see the first render's value forever: they share this variable instead
    let knownIds: string[] = [];

    // Known limit: if the GET fails (error answer or no network), the list stays as it was
    // until the next "open", "resync" or event. Not emptied: a false "0" would be worse
    // Known limit (#238): two races between independent events, until the next GET:
    // - a GET that started before a markRead POST and ends after it brings back readAt: null
    //   and the count goes up again;
    // - when two GETs overlap, the older answer can arrive last and replace the newer list
    async function loadNotifications() {
      try {
        const response = await fetch("/api/notifications");
        if (!response.ok) {
          return;
        }
        const body: NotificationsState = await response.json();
        knownIds = body.notifications.map((notification) => notification.id);
        setState(body);
      } catch {
        // No network: fetch rejects and there is no response; same Known limit as above
      }
    }

    function notifySubscribers(channel: string, data: string) {
      const channelListeners = listenersRef.current.get(channel);
      if (!channelListeners) return;
      for (const listener of channelListeners) {
        listener(data);
      }
    }

    const source = new EventSource("/api/events");
    let hasOpened = false;
    // "open" fires on the first connection and after each reconnection: ask for the list
    // only then, so nothing published before the stream was up is missed (I4). Pass
    // "reconnect" after the first open so pages mounted after navigation still refresh (#441).
    source.addEventListener("open", () => {
      const isReconnect = hasOpened;
      hasOpened = true;
      loadNotifications();
      notifySubscribers("open", isReconnect ? "reconnect" : "");
    });
    // The server lost LISTEN/NOTIFY for a while and events may be missing; the stream itself
    // stayed open, so no "open" comes. The event carries no data: just ask again
    source.addEventListener("resync", () => {
      loadNotifications();
      notifySubscribers("resync", "");
    });
    // The event carries ids only (ADR 0001): the content comes from the GET, which checks permissions
    // A known id means the GET already brought it (the event arrived during that GET)
    source.addEventListener("notification", (event) => {
      const data: { notificationId: string } = JSON.parse(event.data);
      if (knownIds.includes(data.notificationId)) {
        return;
      }
      loadNotifications();
    });
    for (const channel of [
      EVENT_ATTENDEES_CHANNEL,
      EVENT_MESSAGE_CREATED_CHANNEL,
      EVENT_MESSAGE_DELETED_CHANNEL,
      ANALYTICS_UPDATED_CHANNEL,
      HEALTH_CONSENT_UPDATED_CHANNEL,
    ]) {
      source.addEventListener(channel, (event) => {
        notifySubscribers(channel, event.data);
      });
    }

    // Cleanup: React runs it on unmount (logging out), so the tab stops reconnecting (I8)
    return () => {
      source.close();
    };
  }, []);

  // Sends the POST; with 204 marks it read here too, without waiting for the next GET.
  // If it fails, it throws and changes nothing, so the row can show the error
  async function markRead(id: string) {
    const response = await fetch(`/api/notifications/${id}/read`, { method: "POST" });
    if (!response.ok) {
      throw new Error(`POST /api/notifications/${id}/read answered ${response.status}`);
    }
    // An SSE GET may have replaced the state while the POST was on its way:
    // start from the latest state, not from the one this render saw (§49)
    setState((previous) => {
      const target = previous.notifications.find((notification) => notification.id === id);
      const wasUnread = target !== undefined && target.readAt === null;
      return {
        notifications: previous.notifications.map((notification) =>
          notification.id === id && notification.readAt === null
            ? { ...notification, readAt: new Date().toISOString() }
            : notification,
        ),
        // Only if it was unread: the count never goes below the real number
        unreadCount: wasUnread ? previous.unreadCount - 1 : previous.unreadCount,
      };
    });
  }

  const value = {
    notifications: state.notifications,
    unreadCount: state.unreadCount,
    markRead,
    subscribe,
  };
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const value = useContext(NotificationsContext);
  if (value === null) {
    throw new Error("useNotifications must be used inside NotificationsProvider");
  }
  return value;
}

// Same context, returning null outside NotificationsProvider (e.g. isolated SSR/unit tests)
export function useOptionalNotifications() {
  return useContext(NotificationsContext);
}
