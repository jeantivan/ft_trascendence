"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { createEventAction } from "@/lib/events/actions";
import type { TemplateSessionOption } from "@/lib/events/queries";

// The Manager's form in /events (#349), above the sections. The time goes as typed, on the
// club's clock ("2026-12-13T09:30"): the action converts it with the club's zone
export function CreateEventForm({
  orgId,
  templateSessions,
}: {
  orgId: string;
  templateSessions: TemplateSessionOption[];
}) {
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [startsAt, setStartsAt] = useState("");
  // "" is "Sin Template Session": a <select> holds only strings, so null becomes ""
  const [sessionId, setSessionId] = useState("");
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
        const result = await createEventAction(orgId, {
          title,
          location,
          startsAt,
          sessionId: sessionId === "" ? null : sessionId,
        });
        // Empty for the next one; the new Event in Próximos is the confirmation
        if (result.success) {
          setTitle("");
          setLocation("");
          setStartsAt("");
          setSessionId("");
        } else {
          // The fields keep what was typed: the Manager fixes one without typing the rest again
          setError(result.error);
        }
      } catch {
        setError("No se pudo crear el Event. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <Card as="section" aria-labelledby="create-event-heading" className="flex flex-col gap-4">
      <h2 id="create-event-heading" className="font-heading text-headline-md text-text-primary">
        Crear Event
      </h2>

      {error && <Alert variant="error">{error}</Alert>}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormField label="Título" htmlFor="create-event-title">
          <Input
            id="create-event-title"
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Lugar" htmlFor="create-event-location">
          <Input
            id="create-event-location"
            type="text"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Fecha y hora" htmlFor="create-event-starts-at">
          <Input
            id="create-event-starts-at"
            type="datetime-local"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Template Session (opcional)" htmlFor="create-event-session">
          <Select
            id="create-event-session"
            value={sessionId}
            onChange={(event) => setSessionId(event.target.value)}
            options={[
              { value: "", label: "Sin Template Session" },
              ...templateSessions.map((session) => ({ value: session.id, label: session.label })),
            ]}
            disabled={pending}
          />
        </FormField>

        <Button type="submit" disabled={pending} className="self-start">
          {pending ? "Creando..." : "Crear Event"}
        </Button>
      </form>
    </Card>
  );
}
