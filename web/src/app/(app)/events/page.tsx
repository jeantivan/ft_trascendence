import { ClubSelector } from "@/components/club/ClubSelector";
import { EventCard } from "@/components/events/EventCard";
import { EventForm } from "@/components/events/EventForm";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { EventMemberView } from "@/lib/events/contracts";
import { getEventsPage } from "@/lib/events/queries";
import type { OrgRole } from "@/lib/permissions/org-role";

// One of the two sections. started: true in Pasados: no spot buttons, and the label of spotBadge.
// The sections come from getEventsPage with one now, so the page decides it, not each card.
// nextId: the card that glows, or null in Pasados
function EventSection({
  id,
  title,
  emptyText,
  events,
  timezone,
  role,
  started,
  nextId,
}: {
  id: string;
  title: string;
  emptyText: string;
  events: EventMemberView[];
  timezone: string;
  role: OrgRole;
  started: boolean;
  nextId: string | null;
}) {
  const headingId = `${id}-heading`;
  return (
    // A <section> named by its <h2> is a "region": screen readers can jump between them
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="font-heading text-headline-md text-text-primary">
        {title}
      </h2>
      {events.length === 0 ? (
        // One line, not an EmptyState: that is only for the page without a club
        <p className="text-body-md text-text-secondary">{emptyText}</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {events.map((event) => (
            // key: how React tells the cards apart when the list changes
            <li key={event.id}>
              <EventCard
                event={event}
                timezone={timezone}
                role={role}
                started={started}
                next={event.id === nextId}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// /events (#349): the Events of one of the user's clubs, picked with ?orgId=. Which club,
// which Events and what each role gets is decided in getEventsPage, on the server
export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ orgId?: string | string[] }>;
}) {
  const { orgId } = await searchParams;
  // As it arrives: getEventsPage takes the first value and checks it is one of the user's clubs
  const data = await getEventsPage(orgId);
  // The next upcoming Event gets DESIGN.md's Kinetic Glow: the first of Próximos (they come
  // in date order) that is not cancelled. undefined from find becomes null: none goes ahead
  let nextId: string | null = null;
  if (data.status === "ok") {
    nextId = data.upcoming.find((event) => event.cancelledAt === null)?.id ?? null;
  }

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-6">
        <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">Eventos</h1>
        {/* Shows itself only with two clubs or more */}
        {data.status === "ok" && (
          <ClubSelector clubs={data.clubs} currentOrgId={data.activeClub.orgId} path="/events" />
        )}
      </header>
      {data.status === "no-club" ? (
        // Without a membership, the Admin too (#349): the same empty state as /training
        <EmptyState
          icon="groups"
          title="No perteneces a ningún club activo"
          description="Únete a un club de running para ver sus Events y pedir plaza."
          action={
            <Button variant="ghost" href="/club">
              Explorar clubes
            </Button>
          }
        />
      ) : (
        <>
          {/* Above the sections. Only the Manager creates Events (event.write); the action
              checks it again on the server, this only hides the form */}
          {data.role === "manager" && (
            <Card as="section" aria-labelledby="create-event-heading" className="flex flex-col gap-4">
              <h2 id="create-event-heading" className="font-heading text-headline-md text-text-primary">
                Crear Event
              </h2>
              <EventForm mode="create" orgId={data.activeClub.orgId} templateSessions={data.templateSessions} />
            </Card>
          )}
          <EventSection
            id="upcoming"
            title="Próximos"
            emptyText="No hay Events en las próximas 8 semanas"
            events={data.upcoming}
            timezone={data.timezone}
            role={data.role}
            started={false}
            nextId={nextId}
          />
          <EventSection
            id="recent"
            title="Pasados"
            emptyText="No hubo Events en las últimas 4 semanas"
            events={data.recent}
            timezone={data.timezone}
            role={data.role}
            started={true}
            nextId={null}
          />
        </>
      )}
    </div>
  );
}
