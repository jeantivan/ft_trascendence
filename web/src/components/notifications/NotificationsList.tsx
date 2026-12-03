"use client";

import { EmptyState } from "@/components/ui/EmptyState";
import { notificationText } from "@/lib/notifications/catalog";
import { useNotifications } from "./NotificationsProvider";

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
        <li key={notification.id}>{notificationText(notification.type)}</li>
      ))}
    </ul>
  );
}
