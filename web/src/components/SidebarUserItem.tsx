import { Avatar } from "@/components/ui/Avatar";
import type { SidebarUser } from "@/lib/navigation/sidebar-user";

export function SidebarUserItem({ user }: { user: SidebarUser }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <Avatar image={user.image} alt="" size="sm" />
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-sans text-body-sm text-text-primary">
          {user.nick}
        </span>
        <span className="truncate font-heading text-label-caps uppercase text-text-secondary">
          {user.role}
        </span>
      </div>
    </div>
  );
}
