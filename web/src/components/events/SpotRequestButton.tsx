"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { requestSpotAction, withdrawSpotAction } from "@/lib/events/actions";

// Which of the two buttons: the card picks it from the Athlete's Spot Request
export type SpotAction = "request" | "withdraw";

// What changes between the two. Record<SpotAction, ...>: tsc asks for both
const BUTTONS: Record<
  SpotAction,
  { label: string; pendingLabel: string; failed: string; variant: "primary" | "ghost" }
> = {
  request: {
    label: "Solicitar Plaza",
    pendingLabel: "Solicitando...",
    failed: "No se pudo solicitar la plaza. Inténtalo de nuevo.",
    variant: "primary",
  },
  // ghost, not destructive: the Athlete can ask again
  withdraw: {
    label: "Retirar solicitud",
    pendingLabel: "Retirando...",
    failed: "No se pudo retirar la solicitud. Inténtalo de nuevo.",
    variant: "ghost",
  },
};

// Asks for a spot in one Event or withdraws the Spot Request (#349), without confirmation,
// also an approved one. On success the action revalidates /events, so the card comes back
// with its new state
export function SpotRequestButton({ eventId, action }: { eventId: string; action: SpotAction }) {
  const button = BUTTONS[action];
  // pending is true from the click until the action answers: the button is disabled
  // meanwhile (#238, rule 1)
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function send() {
    // Each try starts clean: an old error does not stay next to a new answer
    setError(null);
    startTransition(async () => {
      // Without the catch, an action that throws would reach the error boundary and the whole
      // page would be replaced; with it, the button comes back enabled to try again
      try {
        const result =
          action === "request" ? await requestSpotAction({ eventId }) : await withdrawSpotAction({ eventId });
        if (!result.success) {
          setError(result.error);
        }
      } catch (error) {
        // requireOrgRole redirects when the session is gone or the Athlete is blocked, and Next
        // delivers that redirect by rejecting this promise: rethrown, Next navigates
        unstable_rethrow(error);
        setError(button.failed);
      }
    });
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto">
      {error && <Alert variant="error">{error}</Alert>}
      <Button variant={button.variant} size="sm" className="w-full sm:w-auto" disabled={pending} onClick={send}>
        {pending ? button.pendingLabel : button.label}
      </Button>
    </div>
  );
}
