import { MobileNav } from "@/components/MobileNav";
import { NotificationsProvider } from "@/components/notifications/NotificationsProvider";
import { Sidebar } from "@/components/Sidebar";
import { LegalLinks } from "@/components/ui/LegalLinks";
import { getSidebarUser } from "@/lib/navigation/sidebar-user";
import { getCurrentUser } from "@/lib/permissions/current-user";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Only to show the Admin panel link (#102); each page still checks its own access
  const current = await getCurrentUser();
  const isAdmin = current.ok && current.user.roleGlobal === "admin";
  const sidebarUser = current.ok ? await getSidebarUser(current.user) : null;

  // One SSE stream per tab (ADR 0001): the sidebar, the mobile menu and the pages share it (#326)
  return (
    <NotificationsProvider>
      <div className="flex min-h-screen">
        <Sidebar isAdmin={isAdmin} user={sidebarUser} />
        <div className="flex min-w-0 flex-1 flex-col">
          <MobileNav isAdmin={isAdmin} user={sidebarUser} />
          <main className="mx-auto w-full max-w-content flex-1 p-4 md:p-8">{children}</main>
          <footer className="flex flex-wrap gap-4 border-t border-border-subtle px-4 py-4 text-sm text-text-secondary md:px-8">
            <LegalLinks />
            {/* Hueco: aviso legal (art. 10 LSSI), contenido por decidir */}
          </footer>
        </div>
      </div>
    </NotificationsProvider>
  );
}
