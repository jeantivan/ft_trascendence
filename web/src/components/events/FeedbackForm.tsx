"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { createFeedbackAction } from "@/lib/events/actions";

// The Manager's Feedback for one Athlete of the Event's page (#350), in the row of an Athlete
// without one. On success the action revalidates the page, which comes back with the Feedback
// in that row instead of this form
export function FeedbackForm({
  eventId,
  athleteId,
  athleteNick,
}: {
  eventId: string;
  athleteId: string;
  // As the row shows it: "Sin nick" already applied
  athleteNick: string;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  // pending: from the click until the answer, text and button are disabled (#238, rule 1)
  const [pending, startTransition] = useTransition();
  // One form per row: the Athlete's id keeps each label tied to its own Textarea
  const id = `feedback-${athleteId}`;

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    // Without it the browser would send the form itself and reload the page
    event.preventDefault();
    // Each try starts clean: an old error does not stay next to a new answer
    setError(null);
    startTransition(async () => {
      // Without the catch, an action that throws would reach the error boundary and replace the
      // whole page; with it, the form comes back enabled to try again
      try {
        const result = await createFeedbackAction({ eventId, athleteId, body });
        // The text stays: the Manager does not lose what they wrote
        if (!result.success) {
          setError(result.error);
        }
      } catch (error) {
        // requireOrgRole redirects when the session is gone or the Manager is blocked, and Next
        // delivers that redirect by rejecting this promise: rethrown, Next navigates
        unstable_rethrow(error);
        setError("No se pudo enviar el Feedback. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      {error && <Alert variant="error">{error}</Alert>}
      {/* The nick is seen, as in the rows with Feedback; "Feedback para" is for screen readers.
          The space goes outside the span: inside it, Testing Library's accessible name dropped it
          ("Feedback paralucia") */}
      <label htmlFor={id} className="wrap-anywhere font-heading text-body-sm text-text-primary">
        <span className="sr-only">Feedback para</span> {athleteNick}
      </label>
      <Textarea
        id={id}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={2000}
        required
        disabled={pending}
        // Red border while the Alert shows an error (Textarea.md); the next try clears both
        aria-invalid={Boolean(error)}
      />
      <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Enviando..." : "Enviar Feedback"}
      </Button>
    </form>
  );
}
