"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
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
  cancelOrganizationDeletionAction,
  removeManagerAction,
  scheduleOrganizationDeletionAction,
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
  const router = useRouter();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<AdminClubManager | null>(null);
  const [deletionModal, setDeletionModal] = useState<"schedule" | "cancel" | null>(null);
  const [deletionFeedback, setDeletionFeedback] = useState<{
    variant: "success" | "error";
    text: string;
  } | null>(null);
  const [lastPressed, setLastPressed] = useState<"assign" | "remove" | null>(null);
  const [assignState, setAssignState] = useState<ManagerActionResult | null>(null);
  const [removeState, setRemoveState] = useState<ManagerActionResult | null>(null);
  const [assignPending, startAssignTransition] = useTransition();
  const [removePending, startRemoveTransition] = useTransition();
  const [deletionPending, startDeletionTransition] = useTransition();

  function handleAssignSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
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
    if (pending) return;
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

  function handleDeletionConfirm() {
    if (!deletionModal || pending) return;
    const mode = deletionModal;
    setDeletionFeedback(null);
    startDeletionTransition(async () => {
      try {
        const result =
          mode === "schedule"
            ? await scheduleOrganizationDeletionAction(club.id)
            : await cancelOrganizationDeletionAction(club.id);
        if (result.success) {
          setDeletionFeedback({
            variant: "success",
            text:
              mode === "schedule"
                ? "Borrado del club programado para dentro de 30 días."
                : "Borrado programado del club cancelado.",
          });
        } else {
          setDeletionFeedback({ variant: "error", text: result.error });
          router.refresh();
        }
      } catch (error) {
        unstable_rethrow(error);
        setDeletionFeedback({
          variant: "error",
          text:
            mode === "schedule"
              ? "No se pudo programar el borrado del club. Inténtalo de nuevo."
              : "No se pudo cancelar el borrado del club. Inténtalo de nuevo.",
        });
        router.refresh();
      } finally {
        setDeletionModal(null);
      }
    });
  }

  const managerPending = assignPending || removePending;
  const pending = managerPending || deletionPending;
  const managerIds = new Set(club.managers.map((manager) => manager.id));
  const candidateOptions = candidates
    .filter((candidate) => !managerIds.has(candidate.id))
    .map((candidate) => ({
      value: candidate.id,
      label: formatCandidateLabel(candidate),
    }));

  const feedback = managerFeedback(lastPressed, managerPending, assignState, removeState);
  const selectId = `assign-manager-${club.id}`;

  return (
    <Card as="section" aria-labelledby={`club-title-${club.id}`} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={`club-title-${club.id}`}
              className="font-heading text-headline-sm wrap-anywhere text-text-primary"
            >
              {club.name}
            </h3>
            {club.deleteAt && <Badge variant="warning">Borrado programado</Badge>}
          </div>
          {club.description && (
            <p className="text-body-sm wrap-anywhere text-text-secondary">{club.description}</p>
          )}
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
        {club.deleteAt ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => setDeletionModal("cancel")}
            className="w-full shrink-0 sm:w-auto"
          >
            Cancelar borrado
          </Button>
        ) : (
          <Button
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() => setDeletionModal("schedule")}
            className="w-full shrink-0 sm:w-auto"
          >
            Programar borrado
          </Button>
        )}
      </div>

      {deletionFeedback && (
        <Alert variant={deletionFeedback.variant}>{deletionFeedback.text}</Alert>
      )}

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
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-body-sm wrap-anywhere text-text-primary">
                    {formatCandidateLabel(manager)}
                  </span>
                  {manager.blocked && <Badge variant="warning">Bloqueado</Badge>}
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  className="w-full sm:w-auto sm:shrink-0"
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
            size="sm"
            disabled={pending || selectedUserId === "" || candidateOptions.length === 0}
            className="w-full shrink-0 sm:w-auto"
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
      <Modal
        open={deletionModal !== null}
        onClose={() => !deletionPending && setDeletionModal(null)}
        title={
          deletionModal === "cancel"
            ? `¿Cancelar el borrado de ${club.name}?`
            : `¿Programar el borrado de ${club.name}?`
        }
        footer={
          deletionModal ? (
            <>
              <Button
                variant="ghost"
                disabled={deletionPending}
                onClick={() => setDeletionModal(null)}
              >
                Volver
              </Button>
              <Button
                variant={deletionModal === "schedule" ? "destructive" : "primary"}
                disabled={deletionPending}
                onClick={handleDeletionConfirm}
              >
                {deletionPending
                  ? deletionModal === "schedule"
                    ? "Programando..."
                    : "Cancelando..."
                  : deletionModal === "schedule"
                    ? "Sí, programar borrado"
                    : "Sí, cancelar borrado"}
              </Button>
            </>
          ) : undefined
        }
      >
        {deletionModal === "schedule" ? (
          <p className="text-body-md text-text-secondary">
            El club se eliminará definitivamente dentro de 30 días. Se cancelarán las solicitudes e
            invitaciones pendientes, no se admitirán nuevos miembros y se avisará por correo y
            notificación a todos los miembros.
          </p>
        ) : deletionModal === "cancel" ? (
          <p className="text-body-md text-text-secondary">
            El club dejará de tener el borrado programado, volverá a admitir solicitudes e
            invitaciones y se avisará a los miembros.
          </p>
        ) : null}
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
