"use client";

import { Badge } from "@/components/ui/Badge";
import { useNotifications } from "./NotificationsProvider";

// Unread count inside the Notificaciones link (#326). The number is hidden from screen
// readers and the sr-only text says it once with its meaning, so the link's accessible
// name becomes "Notificaciones, N sin leer"
export function UnreadCountBadge() {
  const { unreadCount } = useNotifications();
  // No permanent "0": nothing at all, and the link's name goes back to "Notificaciones"
  if (unreadCount === 0) {
    return null;
  }
  return (
    <>
      <Badge variant="info" aria-hidden="true" className="ml-auto">
        {unreadCount}
      </Badge>
      <span className="sr-only">, {unreadCount} sin leer</span>
    </>
  );
}
