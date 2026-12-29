"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { reviewRequestAction } from "@/lib/org/actions";
import type { ClubPendingItem } from "@/lib/org/manager-club-queries";
import { formatMemberLabel } from "./member-label";
import { formatDate } from "./request-status";

function ReviewRequestButtons({ orgId, requestId }: { orgId: string; requestId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submitDecision(decision: "approve" | "reject") {
    if (pending) return;
    const formData = new FormData();
    formData.set("requestId", requestId);
    formData.set("decision", decision);

    setError(null);
    startTransition(async () => {
      try {
        const result = await reviewRequestAction(orgId, null, formData);
        if (!result.success) {
          setError(result.error);
        }
      } catch {
        setError("No se pudo resolver la solicitud. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
      {error && <Alert variant="error">{error}</Alert>}
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
        <Button size="sm" disabled={pending} onClick={() => submitDecision("approve")}>
          Aprobar
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => submitDecision("reject")}>
          Rechazar
        </Button>
      </div>
    </div>
  );
}

interface ClubRequestsSectionProps {
  orgId: string;
  pendingRequests: ClubPendingItem[];
}

/**
 * Manager inbox of pending join requests with approve and reject controls.
 */
export function ClubRequestsSection({ orgId, pendingRequests }: ClubRequestsSectionProps) {
  return (
    <Card as="section" aria-labelledby="club-requests-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="club-requests-heading" className="font-heading text-headline-md text-text-primary">
          Solicitudes pendientes
        </h2>
        <Badge variant="neutral">{pendingRequests.length}</Badge>
      </div>

      {pendingRequests.length === 0 ? (
        <p className="text-sm text-text-secondary">No hay solicitudes de ingreso pendientes.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {pendingRequests.map((request) => (
            <li
              key={request.requestId}
              className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-medium wrap-anywhere text-text-primary">{formatMemberLabel(request)}</p>
                <p className="text-sm text-text-secondary">
                  Solicitado el {formatDate(request.createdAt)}
                </p>
              </div>
              <ReviewRequestButtons orgId={orgId} requestId={request.requestId} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
