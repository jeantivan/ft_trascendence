"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

// What the Event actions answer (actions.ts): the reason already as text
export type EventActionResult = { success: true } | { success: false; error: string };

// The Manager's buttons on the Event page (#350). Rejecting, expelling, cancelling and deleting
// are final (CONTEXT.md): with a question, the Manager confirms in a Modal before anything goes out,
// as the admin forms (AccountDeleteForm). Admitting is not: without a question, it goes out at once.
// On success the action revalidates the page, which comes back changed
export function EventActionButton({
  label,
  pendingLabel,
  question,
  failed,
  action,
}: {
  // On the button and on the Modal's confirm button: "Expulsar"
  label: string;
  // While the action is on its way: "Expulsando..."
  pendingLabel: string;
  // The Modal's title: "¿Expulsar a lucia del Event?". Optional (?): without it, no Modal
  question?: string;
  // If the action throws (network, server error)
  failed: string;
  // Called with no arguments: the caller binds its Event and Athlete
  action: () => Promise<EventActionResult>;
}) {
  const [confirming, setConfirming] = useState(false);
  // pending: from the confirmation until the answer, the button is disabled (#238, rule 1)
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function send() {
    setConfirming(false);
    // Each try starts clean: an old error does not stay next to a new answer
    setError(null);
    startTransition(async () => {
      // Without the catch, a throw would reach the error boundary and replace the whole page
      try {
        const result = await action();
        if (!result.success) {
          setError(result.error);
        }
      } catch (error) {
        // Next delivers an action's redirect by rejecting its promise (deleteEventAction goes back
        // to the club's Events): rethrown, Next navigates. Its own errors only; the rest go on
        unstable_rethrow(error);
        setError(failed);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {error && <Alert variant="error">{error}</Alert>}
      {/* Red for what cannot be undone; volt for admitting, the main action of a pending request */}
      <Button
        variant={question === undefined ? "primary" : "destructive"}
        disabled={pending}
        onClick={question === undefined ? send : () => setConfirming(true)}
      >
        {pending ? pendingLabel : label}
      </Button>
      {question !== undefined && (
        <Modal
          open={confirming}
          onClose={() => setConfirming(false)}
          title={question}
          footer={
            <>
              {/* "Volver", not "Cancelar": the Modal of "Cancelar Event" would have two "Cancelar" */}
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Volver
              </Button>
              <Button variant="destructive" onClick={send}>
                {label}
              </Button>
            </>
          }
        >
          <p className="text-body-md text-text-secondary">No se puede deshacer.</p>
        </Modal>
      )}
    </div>
  );
}
