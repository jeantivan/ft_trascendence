import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import type { SpotRequestStatus } from "@/generated/prisma/enums";
import type { SpotAction } from "./SpotRequestButton";

// What the Athlete sees for each state of their Spot Request (DESIGN.md, "Event & Spot
// Request Module"), in its card and in the Event's page (#350). A Record: if a state is ever
// added, tsc points here
export const SPOT_STATES: Record<SpotRequestStatus, { badge: ReactNode; action: SpotAction | null }> = {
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

// Once the Event has started nothing can change (CONTEXT.md). Only the admitted Athlete keeps
// a label, grey and without the volt check, which is for an Event to come. A pending request
// will never be decided and a rejected one no longer matters: nothing, as for a withdrawn one
const STARTED_BADGES: Record<SpotRequestStatus, ReactNode> = {
  withdrawn: null,
  pending: null,
  approved: <Badge variant="neutral">Evento realizado</Badge>,
  rejected: null,
};

// The label for the Athlete's Spot Request, in the card and in the Event's page
export function spotBadge(status: SpotRequestStatus, started: boolean): ReactNode {
  if (started) {
    return STARTED_BADGES[status];
  }
  return SPOT_STATES[status].badge;
}
