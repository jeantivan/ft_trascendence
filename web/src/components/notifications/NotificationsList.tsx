"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { notificationText } from "@/lib/notifications/catalog";
import { useNotifications, type NotificationItem } from "./NotificationsProvider";

// The list of /notifications (#326), read from NotificationsProvider
export function NotificationsList() {
  const { notifications } = useNotifications();

  if (notifications.length === 0) {
    return (
      <EmptyState
        icon="notifications"
        title="No tienes notificaciones"
        description="Aquí verás los avisos de tu club y de tus sesiones."
      />
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {notifications.map((notification) => (
        <NotificationRow key={notification.id} notification={notification} />
      ))}
    </ul>
  );
}

// One component per row: each one needs its own "sending" state, and a hook cannot go inside the .map
function NotificationRow({ notification }: { notification: NotificationItem }) {
  const { markRead } = useNotifications();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  // Disabled while the POST is on its way, so a double click sends only one (rule 1 of #238)
  async function handleMarkRead() {
    setSending(true);
    // A new try: the notice of the previous one goes away
    setFailed(false);
    try {
      await markRead(notification.id);
    } catch {
      setFailed(true);
    } finally {
      // Success or error: the button never stays disabled
      setSending(false);
    }
  }

  return (
    <li>
      {notificationText(notification.type)}
      {failed && <Alert variant="error">No se ha podido marcar como leída. Inténtalo de nuevo.</Alert>}
      {notification.readAt === null && (
        <Button variant="ghost" disabled={sending} onClick={handleMarkRead}>
          Marcar como leída
        </Button>
      )}
    </li>
  );
}
