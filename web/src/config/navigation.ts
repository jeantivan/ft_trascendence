import type { IconName } from "@/components/ui/icons";

export type NavItem = {
  href: string;
  label: string;
  icon?: IconName;
  // Only Notificaciones (#326): the link shows the unread count of NotificationsProvider
  showUnreadCount?: boolean;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/club", label: "Club", icon: "groups" },
  { href: "/training", label: "Entrenamiento", icon: "run" },
  { href: "/events", label: "Eventos", icon: "calendar" },
  { href: "/contacts", label: "Contactos", icon: "chat" },
  { href: "/notifications", label: "Notificaciones", icon: "notifications", showUnreadCount: true },
  { href: "/settings", label: "Ajustes", icon: "settings" },
];

// The Admin panel (#102): only in the menu of an Admin. It is not the protection,
// requireAdmin is: anyone else who types the address gets a 404 (#199)
export const ADMIN_NAV_ITEM: NavItem = { href: "/admin/accounts", label: "Administración", icon: "lock" };

export function navItemsFor(isAdmin: boolean): NavItem[] {
  return isAdmin ? [...NAV_ITEMS, ADMIN_NAV_ITEM] : NAV_ITEMS;
}
