import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import type { EventMemberView } from "@/lib/events/contracts";
import { cn } from "@/lib/cn";
import type { OrgRole } from "@/lib/permissions/org-role";
import { formatEventTime } from "./format";
import { LiveAttendeesCount } from "./LiveAttendeesCount";
import { SPOT_STATES, spotBadge } from "./spot-states";
import { SpotRequestButton } from "./SpotRequestButton";

// An Event in /events (#349), the "Event & Spot Request Module" of DESIGN.md. A Server
// Component: the time is written on the server, on the club's clock (format.ts)
export function EventCard({
  event,
  timezone,
  role,
  started,
  next,
}: {
  event: EventMemberView;
  timezone: string;
  role: OrgRole;
  // true in Pasados. From the page, not from a new Date() here: the same now as the sections
  started: boolean;
  // true for the next upcoming Event: DESIGN.md's Kinetic Glow. The page picks it
  next: boolean;
}) {
  // No Spot Request is painted as a withdrawn one: no label, and the Athlete can ask
  const status = event.mySpotRequest ?? "withdrawn";
  const spot = SPOT_STATES[status];
  const cancelled = event.cancelledAt !== null;
  // Only the Athlete asks for a spot (spotRequest.request), and only before the Event starts
  // and while it is not cancelled. The Manager and the Admin have no Spot Request, so they get
  // no label either
  const canAct = role === "athlete" && !started && !cancelled;

  return (
    // cn joins the classes and leaves out false: without next, no glow
    <Card className={cn("flex flex-col gap-2", next && "shadow-kinetic-glow")}>
      <div className="flex items-start justify-between gap-2">
        {/* h3: the sections Próximos and Pasados are the h2. Only the title links to the Event
            page (#350): the card holds a button, and a button inside a link is not valid HTML */}
        <h3 className="min-w-0 wrap-anywhere font-heading text-headline-sm text-text-primary">
          <Link
            href={`/events/${event.id}`}
            className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-volt"
          >
            {event.title}
          </Link>
        </h3>
        {/* Red, not a neutral grey: whoever had a spot must see it, so nobody turns up */}
        {cancelled && <Badge variant="destructive">Cancelado</Badge>}
      </div>
      {/* dateTime: the exact instant, for the browser and screen readers; the text, for people.
          font-heading: DESIGN.md writes numbers in Space Grotesk, with tabular figures */}
      <p className="flex items-center gap-1.5 text-text-secondary">
        <Icon name="calendar" size={14} className="shrink-0" />
        <time
          dateTime={event.startsAt.toISOString()}
          className="font-heading text-body-sm tabular-nums"
        >
          {formatEventTime(event.startsAt, timezone)}
        </time>
      </p>
      <p className="wrap-anywhere text-body-sm text-text-secondary">{event.location}</p>
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
        <LiveAttendeesCount eventId={event.id} initialCount={event.approvedCount} />
        {/* Cancelled: only "Cancelado". A spot in an Event that will not happen means nothing */}
        {!cancelled && spotBadge(status, started)}
      </div>
      {canAct && spot.action !== null && (
        <SpotRequestButton eventId={event.id} action={spot.action} />
      )}
    </Card>
  );
}
