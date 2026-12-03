import { NotificationsList } from "@/components/notifications/NotificationsList";

// No data is read here: the list comes from GET /api/notifications (requireApiAuth)
// through the NotificationsProvider of the (app) layout (#326)
export default function NotificationsPage() {
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="border-b border-border-subtle pb-6">
        <h1 className="font-heading text-headline-lg-mobile md:text-headline-lg text-text-primary">Notificaciones</h1>
      </header>
      <NotificationsList />
    </div>
  );
}
