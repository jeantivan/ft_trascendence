import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import type { SpotRequestStatus } from "@/generated/prisma/enums";
import type { EventMemberView } from "@/lib/events/contracts";
import type { OrgRole } from "@/lib/permissions/org-role";
import { formatEventTime } from "./format";
import { SpotRequestButton } from "./SpotRequestButton";

// What the Athlete sees for each state of their Spot Request (DESIGN.md, "Event & Spot
// Request Module"). A Record: if a state is ever added, tsc points here
const SPOT_STATES: Record<SpotRequestStatus, { badge: ReactNode; action: "request" | "withdraw" | null }> = {
  // As if there were none: the Athlete can ask again (CONTEXT.md)
  withdrawn: { badge: null, action: "request" },
  pending: {
    badge: (
      <Badge variant="warning">
        {/* The amber pulse of DESIGN.md: waiting for a Manager */}
        <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-volume-alert" />
        Plaza Solicitada
      </Badge>
    ),
    action: "withdraw",
  },
  approved: {
    badge: (
      // fartlek is the volt (#ccff00) of DESIGN.md's "volt check"
      <Badge variant="fartlek">
        <Icon name="check" size={12} />
        Plaza Confirmada
      </Badge>
    ),
    action: "withdraw",
  },
  // Rejected or expelled (the same in CONTEXT.md): they cannot ask again, so no button.
  // Jean's answer pending in #349: this is the proposal
  rejected: { badge: <Badge variant="neutral">Sin plaza</Badge>, action: null },
};

// "1 apuntado", "3 apuntados": only how many, never who (#2). No capacity: Events have none
function attendeesLabel(count: number): string {
  if (count === 1) {
    return "1 apuntado";
  }
  return `${count} apuntados`;
}

// An Event in /events (#349), the "Event & Spot Request Module" of DESIGN.md. A Server
// Component: the time is written on the server, on the club's clock (format.ts)
export function EventCard({
  event,
  timezone,
  role,
  started,
}: {
  event: EventMemberView;
  timezone: string;
  role: OrgRole;
  // true in Recientes. From the page, not from a new Date() here: the same now as the sections
  started: boolean;
}) {
  // No Spot Request is painted as a withdrawn one: no label, and the Athlete can ask
  const spot = SPOT_STATES[event.mySpotRequest ?? "withdrawn"];
  const cancelled = event.cancelledAt !== null;
  // Only the Athlete asks for a spot (spotRequest.request), and only before the Event starts
  // and while it is not cancelled. The Manager and the Admin have no Spot Request, so they get
  // no label either
  const canAct = role === "athlete" && !started && !cancelled;

  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        {/* h3: the sections Próximos and Recientes are the h2 */}
        <h3 className="font-heading text-headline-sm text-text-primary">{event.title}</h3>
        {/* Red, not a neutral grey: whoever had a spot must see it, so nobody turns up */}
        {cancelled && <Badge variant="destructive">Cancelado</Badge>}
      </div>
      {/* dateTime: the exact instant, for the browser and screen readers; the text, for people */}
      <time dateTime={event.startsAt.toISOString()} className="text-body-sm text-text-secondary">
        {formatEventTime(event.startsAt, timezone)}
      </time>
      <p className="text-body-sm text-text-secondary">{event.location}</p>
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
        <p className="text-body-sm text-text-secondary tabular-nums">{attendeesLabel(event.approvedCount)}</p>
        {spot.badge}
      </div>
      {canAct && spot.action !== null && (
        <SpotRequestButton eventId={event.id} action={spot.action} />
      )}
    </Card>
  );
}
