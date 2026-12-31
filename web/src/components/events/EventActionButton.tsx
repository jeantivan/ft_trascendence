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
  blocked,
  failed,
  action,
  size = "md",
  className,
}: {
  // On the button and on the Modal's confirm button: "Expulsar"
  label: string;
  // While the action is on its way: "Expulsando..."
  pendingLabel: string;
  // The Modal's title: "¿Expulsar a lucia del Event?". Optional (?): without it, no Modal
  question?: string;
  // Why the server would refuse it, as the page already knows: the click shows it instead of
  // asking or sending (pending-reports, #352). Optional: without it, the button works as always
  blocked?: string;
  // If the action throws (network, server error)
  failed: string;
  // Called with no arguments: the caller binds its Event and Athlete
  action: () => Promise<EventActionResult>;
  size?: "md" | "sm";
  className?: string;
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

  function press() {
    if (blocked !== undefined) {
      setError(blocked);
      return;
    }
    if (question === undefined) {
      send();
    } else {
      setConfirming(true);
    }
  }

  // The warning takes the button's place: pressing again would only repeat it, so the button stays
  // hidden until the page reloads. error === blocked, not error !== null: an older error of send()
  // (failed) is not this warning, and keeps the button.
  // Known limit (#238): if the Admin decides the report and this page revalidates while the warning
  // shows, blocked goes away and the old warning moves below the row until the button sends again
  const refused = blocked !== undefined && error === blocked;

  // Without a box of its own (<>): in a flex-wrap container (e.g. "Borrar Event") the button
  // and its Alert are direct items of the row; in a 2-column mobile grid the Alert spans both
  // columns. In a wrapper box, a long text widened it and stretched the button (#352)
  return (
    <>
      {refused ? (
        // Takes the button's place: col-span-2 keeps it full-width on its own row inside a
        // 2-column mobile action grid (#471), while from sm upward (or in flex-wrap) min-w-0
        // lets the text wrap beside the remaining buttons without pushing the row out
        <div className="col-span-2 grid min-h-11 min-w-0 sm:col-span-1 [&>div]:items-center [&>div]:py-2">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : (
        // Red for what cannot be undone; volt for admitting, the main action of a pending request
        <Button
          variant={question === undefined ? "primary" : "destructive"}
          size={size}
          className={className}
          disabled={pending}
          onClick={press}
        >
          {pending ? pendingLabel : label}
        </Button>
      )}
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
      {/* The other errors keep the button: below the row. col-span-2 + basis-full: a line of its
          own in both mobile grid and desktop flex. order-last: after every button of the row */}
      {error && !refused && (
        <div className="order-last col-span-2 basis-full">
          <Alert variant="error">{error}</Alert>
        </div>
      )}
    </>
  );
}
