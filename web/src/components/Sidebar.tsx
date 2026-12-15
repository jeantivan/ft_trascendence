import { Logo } from "@/components/ui/Logo";
import { navItemsFor } from "@/config/navigation";
import type { SidebarUser } from "@/lib/navigation/sidebar-user";
import { LogoutButton } from "./LogoutButton";
import { NavLink } from "./NavLink";
import { SidebarUserItem } from "./SidebarUserItem";

export function Sidebar({
  isAdmin = false,
  user = null,
}: {
  isAdmin?: boolean;
  user?: SidebarUser | null;
}) {
  return (
    <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-border-subtle bg-surface-elevated p-4 md:sticky md:top-0 md:flex md:h-screen md:overflow-y-auto">
      <div className="flex flex-col gap-6">
        <Logo className="mx-3 h-8 w-auto self-start" />
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {navItemsFor(isAdmin).map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              showUnreadCount={item.showUnreadCount}
            />
          ))}
        </nav>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        {user && <SidebarUserItem user={user} />}
        <div className="border-t border-border-subtle pt-3">
          <LogoutButton />
        </div>
      </div>
    </aside>
  );
}
