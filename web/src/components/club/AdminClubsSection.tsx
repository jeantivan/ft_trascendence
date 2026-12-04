"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import {
  assignManagerAction,
  removeManagerAction,
  type ManagerActionResult,
} from "@/lib/org/actions";
import type {
  AdminClubManager,
  AdminClubSummary,
  ManagerCandidate,
} from "@/lib/org/admin-club-queries";
import { formatCandidateLabel } from "./CreateClubForm";
import { AdminClubGroupsSection } from "./AdminClubGroupsSection";
import { formatDate } from "./request-status";

function managerFeedback(
  lastPressed: "assign" | "remove" | null,
  pending: boolean,
  assignState: ManagerActionResult | null,
  removeState: ManagerActionResult | null,
): { variant: "success" | "error"; text: string } | null {
  if (!lastPressed || pending) return null;
  const result = lastPressed === "assign" ? assignState : removeState;
  if (!result) return null;
  if (result.success) {
    return {
      variant: "success",
      text: lastPressed === "assign" ? "Manager asignado al club." : "Manager retirado del club.",
    };
  }
  return { variant: "error", text: result.error };
}

function AdminClubCard({
  club,
  candidates,
}: {
  club: AdminClubSummary;
  candidates: ManagerCandidate[];
}) {
  const [selectedUserId, setSelectedUserId] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<AdminClubManager | null>(null);
  const [lastPressed, setLastPressed] = useState<"assign" | "remove" | null>(null);
  const [assignState, setAssignState] = useState<ManagerActionResult | null>(null);
  const [removeState, setRemoveState] = useState<ManagerActionResult | null>(null);
  const [assignPending, startAssignTransition] = useTransition();
  const [removePending, startRemoveTransition] = useTransition();

  function handleAssignSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (assignPending || removePending) return;
    const formData = new FormData(event.currentTarget);
    setLastPressed("assign");
    startAssignTransition(async () => {
      try {
        const result = await assignManagerAction(club.id, null, formData);
        setAssignState(result);
        if (result.success) {
          setSelectedUserId("");
        }
      } catch {
        setAssignState({ success: false, error: "No se pudo asignar el Manager. Inténtalo de nuevo." });
      }
    });
  }

  function handleRemoveSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (assignPending || removePending) return;
    const formData = new FormData(event.currentTarget);
    setLastPressed("remove");
    startRemoveTransition(async () => {
      try {
        const result = await removeManagerAction(club.id, null, formData);
        setRemoveState(result);
      } catch {
        setRemoveState({ success: false, error: "No se pudo retirar el Manager. Inténtalo de nuevo." });
      } finally {
        setConfirmTarget(null);
      }
    });
  }

  const pending = assignPending || removePending;
  const managerIds = new Set(club.managers.map((manager) => manager.id));
  const candidateOptions = candidates
    .filter((candidate) => !managerIds.has(candidate.id))
    .map((candidate) => ({
      value: candidate.id,
      label: formatCandidateLabel(candidate),
    }));

  const feedback = managerFeedback(lastPressed, pending, assignState, removeState);
  const selectId = `assign-manager-${club.id}`;

  return (
    <Card as="section" aria-labelledby={`club-title-${club.id}`} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={`club-title-${club.id}`}
              className="font-heading text-headline-sm text-text-primary"
            >
              {club.name}
            </h3>
            {club.deleteAt && <Badge variant="warning">Borrado programado</Badge>}
          </div>
          {club.description && <p className="text-body-sm text-text-secondary">{club.description}</p>}
          <p className="text-body-sm text-text-secondary">
            Zona horaria: {club.timezone} · {club.memberCount}{" "}
            {club.memberCount === 1 ? "miembro" : "miembros"}
          </p>
          {club.deleteAt && (
            <p className="text-body-sm text-text-secondary">
              Borrado programado para el {formatDate(new Date(club.deleteAt))}.
            </p>
          )}
        </div>
      </div>

      <section aria-label={`Managers de ${club.name}`} className="flex flex-col gap-4">
        <h4 className="font-heading text-body-md font-semibold text-text-primary">Managers</h4>

        {feedback && <Alert variant={feedback.variant}>{feedback.text}</Alert>}

        {club.managers.length === 0 ? (
          <Alert variant="info">Este club no tiene Managers actualmente.</Alert>
        ) : (
          <ul className="divide-y divide-border-subtle rounded border border-border-subtle bg-surface-overlay px-4">
            {club.managers.map((manager) => (
              <li
                key={manager.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-sm text-text-primary">
                    {formatCandidateLabel(manager)}
                  </span>
                  {manager.blocked && <Badge variant="warning">Bloqueado</Badge>}
                </div>
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() => setConfirmTarget(manager)}
                >
                  Retirar
                </Button>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={handleAssignSubmit}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <div className="min-w-0 flex-1">
            <FormField label="Asignar Manager" htmlFor={selectId}>
              <Select
                id={selectId}
                name="userId"
                value={selectedUserId}
                onChange={(event) => setSelectedUserId(event.target.value)}
                placeholder={
                  candidateOptions.length === 0
                    ? "No hay más usuarios disponibles"
                    : "Selecciona un usuario"
                }
                options={candidateOptions}
                disabled={pending || candidateOptions.length === 0}
              />
            </FormField>
          </div>
          <Button
            type="submit"
            disabled={pending || selectedUserId === "" || candidateOptions.length === 0}
            className="shrink-0"
          >
            {assignPending ? "Asignando..." : "Asignar Manager"}
          </Button>
        </form>
      </section>

      <AdminClubGroupsSection orgId={club.id} clubName={club.name} groups={club.groups} />

      <Modal
        open={confirmTarget !== null}
        onClose={() => !removePending && setConfirmTarget(null)}
        title={
          confirmTarget
            ? `¿Retirar a ${formatCandidateLabel(confirmTarget)} como Manager?`
            : "Retirar Manager"
        }
      >
        {confirmTarget && (
          <form
            onSubmit={handleRemoveSubmit}
            className="flex flex-col gap-4"
          >
            <input type="hidden" name="userId" value={confirmTarget.id} />
            <p className="text-body-md text-text-secondary">
              Dejará de gestionar {club.name}, pero seguirá en el club como Atleta.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                disabled={removePending}
                onClick={() => setConfirmTarget(null)}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="destructive" disabled={removePending}>
                {removePending ? "Retirando..." : "Sí, retirar"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}

// Admin list of clubs and Manager controls (#222)
export function AdminClubsSection({
  clubs,
  candidates,
}: {
  clubs: AdminClubSummary[];
  candidates: ManagerCandidate[];
}) {
  return (
    <section aria-labelledby="admin-clubs-heading" className="flex flex-col gap-4">
      <h2 id="admin-clubs-heading" className="font-heading text-headline-md text-text-primary">
        Clubes existentes
      </h2>

      {clubs.length === 0 ? (
        <p className="text-body-md text-text-secondary">Todavía no hay clubes.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {clubs.map((club) => (
            <AdminClubCard key={club.id} club={club} candidates={candidates} />
          ))}
        </div>
      )}
    </section>
  );
}
