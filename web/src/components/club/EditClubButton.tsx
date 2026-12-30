"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { updateOrganizationAction } from "@/lib/org/actions";
import { DESCRIPTION_MAX_LENGTH } from "@/lib/org/schemas";
import { TIMEZONE_OPTIONS } from "./CreateClubForm";

// Manager-only control in /club (#435): edits club description and timezone in a Modal
export function EditClubButton({
  orgId,
  clubName,
  initialDescription,
  initialTimezone,
}: {
  orgId: string;
  clubName: string;
  initialDescription: string | null;
  initialTimezone: string;
}) {
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState(initialDescription ?? "");
  const [timezone, setTimezone] = useState(initialTimezone);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openModal() {
    setDescription(initialDescription ?? "");
    setTimezone(initialTimezone);
    setError(null);
    setOpen(true);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateOrganizationAction(orgId, null, formData);
        if (result.success) {
          setOpen(false);
        } else {
          setError(result.error);
        }
      } catch (err) {
        unstable_rethrow(err);
        setError("No se pudo actualizar el club. Inténtalo de nuevo.");
      }
    });
  }

  const formId = `edit-club-form-${orgId}`;
  const descriptionId = `edit-club-description-${orgId}`;
  const timezoneId = `edit-club-timezone-${orgId}`;

  return (
    <>
      <Button variant="ghost" size="sm" className="w-full sm:w-auto" onClick={openModal}>
        Editar club
      </Button>
      <Modal
        open={open}
        onClose={() => !pending && setOpen(false)}
        title={`Editar ${clubName}`}
        footer={
          open ? (
            <>
              <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" form={formId} disabled={pending}>
                {pending ? "Guardando..." : "Guardar cambios"}
              </Button>
            </>
          ) : undefined
        }
      >
        {open && (
          <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && <Alert variant="error">{error}</Alert>}

            <div className="flex flex-col gap-1">
              <label htmlFor={descriptionId} className="text-body-sm font-medium text-text-primary">
                Descripción (opcional)
              </label>
              <Textarea
                id={descriptionId}
                name="description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={DESCRIPTION_MAX_LENGTH}
                disabled={pending}
              />
            </div>

            <FormField label="Zona horaria" htmlFor={timezoneId}>
              <Select
                id={timezoneId}
                name="timezone"
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                options={TIMEZONE_OPTIONS}
                disabled={pending}
              />
            </FormField>
          </form>
        )}
      </Modal>
    </>
  );
}
