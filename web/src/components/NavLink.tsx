"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UnreadCountBadge } from "@/components/notifications/UnreadCountBadge";
import { Icon } from "@/components/ui/Icon";
import type { NavItem } from "@/config/navigation";

export function NavLink({ href, label, icon, showUnreadCount }: NavItem) {
  const pathname = usePathname();
  const isActive = pathname === href || pathname.startsWith(`${href}/`);

  const base =
    "flex min-h-11 items-center gap-3 rounded px-3 py-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-volt md:min-h-0";
  const state = isActive
    ? "border-l-2 border-volt bg-surface-overlay font-heading font-semibold text-volt"
    : "text-text-secondary hover:bg-surface-overlay hover:text-text-primary";

  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={`${base} ${state}`}
    >
      {icon && <Icon name={icon} size={18} className="shrink-0" />}
      {label}
      {showUnreadCount && <UnreadCountBadge />}
    </Link>
  );
}
