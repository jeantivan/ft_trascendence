"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

// One item of GET /api/notifications in JSON: id as a string (JSON has no BigInt), dates as ISO strings
export type NotificationItem = {
  id: string;
  type: string;
  payload: unknown;
  readAt: string | null;
  createdAt: string;
};

type NotificationsState = {
  notifications: NotificationItem[];
  unreadCount: number;
};

const NotificationsContext = createContext<NotificationsState | null>(null);

// One SSE stream per tab (ADR 0001), shared by the sidebar, the mobile menu and /notifications (#326)
export function NotificationsProvider({ children }: { children: ReactNode }) {
  // List and count in one state, so they always change together
  const [state, setState] = useState<NotificationsState>({ notifications: [], unreadCount: 0 });

  useEffect(() => {
    // Ids of the last list received. The listeners are created once, so reading `state` there
    // would see the first render's value forever: they share this variable instead
    let knownIds: string[] = [];

    async function loadNotifications() {
      const response = await fetch("/api/notifications");
      const body: NotificationsState = await response.json();
      knownIds = body.notifications.map((notification) => notification.id);
      setState(body);
    }

    const source = new EventSource("/api/events");
    // "open" fires on the first connection and after each reconnection: ask for the list
    // only then, so nothing published before the stream was up is missed (I4)
    source.addEventListener("open", () => {
      loadNotifications();
    });
    // The server lost LISTEN/NOTIFY for a while and events may be missing; the stream itself
    // stayed open, so no "open" comes. The event carries no data: just ask again
    source.addEventListener("resync", () => {
      loadNotifications();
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

    // Cleanup: React runs it on unmount (logging out), so the tab stops reconnecting (I8)
    return () => {
      source.close();
    };
  }, []);

  return <NotificationsContext.Provider value={state}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const value = useContext(NotificationsContext);
  if (value === null) {
    throw new Error("useNotifications must be used inside NotificationsProvider");
  }
  return value;
}
