"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { createEventAction, updateEventAction } from "@/lib/events/actions";
import type { EventFormValues, TemplateSessionOption } from "@/lib/events/queries";

// Create (in /events, #349) or edit (in the Event's page, #350). A discriminated union, as
// EventPageData: mode says which other props there are, and tsc asks for them
type EventFormProps = { templateSessions: TemplateSessionOption[] } & (
  | { mode: "create"; orgId: string }
  // onSaved: the page closes its Modal. initial: the Event as getEventPage gives it
  | { mode: "edit"; eventId: string; initial: EventFormValues; onSaved: () => void }
);

// What changes between the two modes. Record<mode, ...>: tsc asks for both
const TEXTS: Record<EventFormProps["mode"], { submit: string; pending: string; failed: string }> = {
  create: { submit: "Crear Event", pending: "Creando...", failed: "No se pudo crear el Event. Inténtalo de nuevo." },
  edit: { submit: "Guardar cambios", pending: "Guardando...", failed: "No se pudo guardar el Event. Inténtalo de nuevo." },
};

// A new Event starts empty
const EMPTY: EventFormValues = { title: "", location: "", startsAt: "", sessionId: "" };

// The Manager's form. The time goes as typed, on the club's clock ("2026-12-13T09:30"): the
// action converts it with the club's zone. Only the form: the page puts it in its Card or Modal.
// props whole, not destructured: props.mode === "edit" then narrows props.eventId and the rest
export function EventForm(props: EventFormProps) {
  const texts = TEXTS[props.mode];
  const initial = props.mode === "edit" ? props.initial : EMPTY;
  const [title, setTitle] = useState(initial.title);
  const [location, setLocation] = useState(initial.location);
  const [startsAt, setStartsAt] = useState(initial.startsAt);
  // "" is "Sin Template Session": a <select> holds only strings, so null becomes "". In edit
  // mode it starts on the Event's Session, so saving without touching it keeps it (I3)
  const [sessionId, setSessionId] = useState(initial.sessionId);
  const [error, setError] = useState<string | null>(null);
  // pending: the button is disabled while sending, the only guard against a double click
  // here (#238, rule 1 and row 16)
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    // Without it the browser would send the form itself and reload the page
    event.preventDefault();
    // Each try starts clean: an old error does not stay next to a new answer
    setError(null);
    startTransition(async () => {
      // Without the catch, an action that throws would reach the error boundary and the whole
      // page would be replaced; with it, the button comes back enabled to try again
      try {
        const values = { title, location, startsAt, sessionId: sessionId === "" ? null : sessionId };
        const result =
          props.mode === "create"
            ? await createEventAction(props.orgId, values)
            : await updateEventAction({ ...values, eventId: props.eventId });
        // One question per branch: then tsc narrows result in the first and props in the others
        if (!result.success) {
          // The fields keep what was typed: the Manager fixes one without typing the rest again
          setError(result.error);
        } else if (props.mode === "create") {
          // Empty for the next one; the new Event in Próximos is the confirmation
          setTitle("");
          setLocation("");
          setStartsAt("");
          setSessionId("");
        } else {
          // Edit: the fields stay, and the page closes its Modal
          props.onSaved();
        }
      } catch (error) {
        // requireOrgRole redirects when the session is gone or the Manager is blocked, and Next
        // delivers that redirect by rejecting this promise: rethrown, Next navigates
        unstable_rethrow(error);
        setError(texts.failed);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert variant="error">{error}</Alert>}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormField label="Título" htmlFor={`${props.mode}-event-title`}>
          <Input
            id={`${props.mode}-event-title`}
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Lugar" htmlFor={`${props.mode}-event-location`}>
          <Input
            id={`${props.mode}-event-location`}
            type="text"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Fecha y hora" htmlFor={`${props.mode}-event-starts-at`}>
          <Input
            id={`${props.mode}-event-starts-at`}
            type="datetime-local"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Template Session (opcional)" htmlFor={`${props.mode}-event-session`}>
          <Select
            id={`${props.mode}-event-session`}
            value={sessionId}
            onChange={(event) => setSessionId(event.target.value)}
            options={[
              { value: "", label: "Sin Template Session" },
              ...props.templateSessions.map((session) => ({ value: session.id, label: session.label })),
            ]}
            disabled={pending}
          />
        </FormField>

        <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-auto sm:self-start">
          {pending ? texts.pending : texts.submit}
        </Button>
      </form>
    </div>
  );
}
