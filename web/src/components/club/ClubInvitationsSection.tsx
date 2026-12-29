"use client";

import { type FormEvent, useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import {
  inviteByEmailAction,
  revokeInvitationAction,
  type InviteByEmailActionResult,
} from "@/lib/org/actions";
import type { ClubPendingInvitationItem } from "@/lib/org/manager-club-queries";
import { formatDate } from "./request-status";

function RevokeInvitationButton({ orgId, requestId }: { orgId: string; requestId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleRevoke() {
    if (pending) return;
    const formData = new FormData();
    formData.set("requestId", requestId);

    setError(null);
    startTransition(async () => {
      try {
        const result = await revokeInvitationAction(orgId, null, formData);
        if (!result.success) {
          setError(result.error);
        }
      } catch {
        setError("No se pudo revocar la invitación. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
      {error && <Alert variant="error">{error}</Alert>}
      <Button variant="ghost" size="sm" disabled={pending} onClick={handleRevoke} className="w-full sm:w-auto">
        {pending ? "Revocando..." : "Revocar"}
      </Button>
    </div>
  );
}

interface ClubInvitationsSectionProps {
  orgId: string;
  deletionScheduled: boolean;
  pendingInvitations: ClubPendingInvitationItem[];
}

/**
 * Manager invite-by-email form (neutral anti-enumeration feedback) and pending sent invitations.
 */
export function ClubInvitationsSection({
  orgId,
  deletionScheduled,
  pendingInvitations,
}: ClubInvitationsSectionProps) {
  const [email, setEmail] = useState("");
  const [result, setResult] = useState<InviteByEmailActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || deletionScheduled) return;

    const formData = new FormData();
    formData.set("email", email);

    startTransition(async () => {
      try {
        const next = await inviteByEmailAction(orgId, null, formData);
        setResult(next);
        if (next.success) {
          setEmail("");
        }
      } catch {
        setResult({
          success: false,
          error: "No se pudo enviar la invitación. Inténtalo de nuevo.",
        });
      }
    });
  }

  return (
    <Card as="section" aria-labelledby="club-invitations-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="club-invitations-heading" className="font-heading text-headline-md text-text-primary">
          Invitar al club
        </h2>
        <Badge variant="neutral">{pendingInvitations.length}</Badge>
      </div>

      {deletionScheduled && (
        <Alert variant="info">
          Este club tiene el borrado programado y no admite nuevas invitaciones.
        </Alert>
      )}

      {result && (
        <Alert variant={result.success ? "info" : "error"}>
          {result.success ? result.message : result.error}
        </Alert>
      )}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <FormField label="Correo electrónico" htmlFor="club-invite-email">
            <Input
              id="club-invite-email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="atleta@ejemplo.com"
              disabled={pending || deletionScheduled}
            />
          </FormField>
        </div>
        <Button type="submit" disabled={pending || deletionScheduled} className="w-full sm:w-auto">
          {pending ? "Enviando..." : "Enviar invitación"}
        </Button>
      </form>

      <div className="flex flex-col gap-3">
        <h3 className="font-heading text-base font-semibold text-text-primary">
          Invitaciones pendientes enviadas
        </h3>
        {pendingInvitations.length === 0 ? (
          <p className="text-sm text-text-secondary">No hay invitaciones pendientes.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {pendingInvitations.map((invitation) => (
              <li
                key={invitation.requestId}
                className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-medium wrap-anywhere text-text-primary">{invitation.email}</p>
                  <p className="text-sm text-text-secondary">
                    Invitado el {formatDate(invitation.createdAt)}
                  </p>
                </div>
                <RevokeInvitationButton orgId={orgId} requestId={invitation.requestId} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
