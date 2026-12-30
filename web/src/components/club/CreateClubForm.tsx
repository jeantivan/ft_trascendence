"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { createOrganizationAction, type CreateOrganizationActionResult } from "@/lib/org/actions";
import type { ManagerCandidate } from "@/lib/org/admin-club-queries";
import { DESCRIPTION_MAX_LENGTH, NAME_MAX_LENGTH } from "@/lib/org/schemas";

const DEFAULT_TIMEZONE = "Europe/Madrid";

export const TIMEZONE_OPTIONS = Array.from(new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]))
  .sort((a, b) => a.localeCompare(b))
  .map((zone) => ({ value: zone, label: zone }));

export function formatCandidateLabel(user: Pick<ManagerCandidate, "nick" | "email">): string {
  return user.nick ? `${user.nick} (${user.email})` : user.email;
}

// Admin form in /club (#222): creates a club with at least one initial Manager
export function CreateClubForm({ candidates }: { candidates: ManagerCandidate[] }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [managerId, setManagerId] = useState("");
  const [state, setState] = useState<CreateOrganizationActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const candidateOptions = candidates.map((candidate) => ({
    value: candidate.id,
    label: formatCandidateLabel(candidate),
  }));

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    setState(null);
    startTransition(async () => {
      try {
        const result = await createOrganizationAction(null, formData);
        setState(result);
        if (result.success) {
          setName("");
          setDescription("");
          setTimezone(DEFAULT_TIMEZONE);
          setManagerId("");
        }
      } catch {
        setState({ success: false, error: "No se pudo crear el club. Inténtalo de nuevo." });
      }
    });
  }

  return (
    <Card as="section" aria-labelledby="create-club-heading" className="flex flex-col gap-4">
      <h2 id="create-club-heading" className="font-heading text-headline-md text-text-primary">
        Crear club
      </h2>

      {candidates.length === 0 && (
        <Alert variant="info">
          No hay cuentas activas disponibles para nombrar un Manager inicial.
        </Alert>
      )}

      {state && (
        <Alert variant={state.success ? "success" : "error"}>
          {state.success ? "Club creado correctamente." : state.error}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormField label="Nombre del club" htmlFor="create-club-name">
          <Input
            id="create-club-name"
            name="name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={NAME_MAX_LENGTH}
            disabled={pending}
            required
          />
        </FormField>

        <FormField label="Descripción (opcional)" htmlFor="create-club-description">
          <Input
            id="create-club-description"
            name="description"
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={DESCRIPTION_MAX_LENGTH}
            disabled={pending}
          />
        </FormField>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Zona horaria" htmlFor="create-club-timezone">
            <Select
              id="create-club-timezone"
              name="timezone"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              options={TIMEZONE_OPTIONS}
              disabled={pending}
            />
          </FormField>

          <FormField label="Manager inicial" htmlFor="create-club-manager">
            <Select
              id="create-club-manager"
              name="managerIds"
              value={managerId}
              onChange={(event) => setManagerId(event.target.value)}
              placeholder="Selecciona un usuario"
              options={candidateOptions}
              disabled={pending || candidates.length === 0}
              required
            />
          </FormField>
        </div>

        <Button
          type="submit"
          size="sm"
          disabled={pending || candidates.length === 0 || name.trim().length === 0 || managerId === ""}
          className="w-full sm:w-auto sm:self-start"
        >
          {pending ? "Creando..." : "Crear club"}
        </Button>
      </form>
    </Card>
  );
}
