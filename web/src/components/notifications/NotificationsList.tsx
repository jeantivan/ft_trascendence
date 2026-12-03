"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/cn";
import { notificationText } from "@/lib/notifications/catalog";
import { useNotifications, type NotificationItem } from "./NotificationsProvider";

// Always Madrid time, as the Admin panel: the same text on any machine, also in a CI in UTC.
// Created once, not on every render
const DATE_FORMAT = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  dateStyle: "medium",
  timeStyle: "short",
});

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
      {/* Read ones dimmed, unread ones in full color (design choice for Jean to confirm in the PR) */}
      <Card className={cn("flex flex-col items-start gap-3", notification.readAt !== null && "text-text-muted")}>
        <p>{notificationText(notification.type)}</p>
        <time dateTime={notification.createdAt} className="text-body-sm text-text-muted">
          {DATE_FORMAT.format(new Date(notification.createdAt))}
        </time>
        {failed && <Alert variant="error">No se ha podido marcar como leída. Inténtalo de nuevo.</Alert>}
        {notification.readAt === null && (
          <Button variant="ghost" disabled={sending} onClick={handleMarkRead}>
            Marcar como leída
          </Button>
        )}
      </Card>
    </li>
  );
}
