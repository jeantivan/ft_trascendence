"use client";

import { useState } from "react";
import { EventForm } from "@/components/events/EventForm";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { EventFormValues, TemplateSessionOption } from "@/lib/events/queries";

// The Event page is a Server Component and cannot hold state: this small client component holds
// whether the Modal is open (precedent: TemplateFormModal, whose parent holds it)
export function EditEventButton({
  eventId,
  initial,
  templateSessions,
  size = "md",
  className,
}: {
  eventId: string;
  initial: EventFormValues;
  templateSessions: TemplateSessionOption[];
  size?: "md" | "sm";
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Ghost: DESIGN.md's secondary action. Editing is not final, as cancelling or deleting */}
      <Button variant="ghost" size={size} className={className} onClick={() => setOpen(true)}>
        Editar
      </Button>
      {/* No footer: the form has its own "Guardar cambios" */}
      <Modal open={open} onClose={() => setOpen(false)} title="Editar Event">
        {/* Mounted only while open: each opening starts again from initial, and what was
            typed and not saved is dropped. useState reads initial only when it mounts */}
        {open && (
          <EventForm
            mode="edit"
            eventId={eventId}
            initial={initial}
            templateSessions={templateSessions}
            // Saved: the action revalidates the page, which brings the new initial
            onSaved={() => setOpen(false)}
          />
        )}
      </Modal>
    </>
  );
}
