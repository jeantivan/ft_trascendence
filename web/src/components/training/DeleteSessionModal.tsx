"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import {
  deleteFreeSessionAction,
  deleteManagerSessionAction,
} from "@/lib/training/actions";
import type { ScheduleSessionItem } from "@/lib/training/queries";
import { getTrainingActionError } from "./action-error";
import {
  SESSION_ORIGIN_LABELS,
  SESSION_TYPE_LABELS,
  formatScheduleDateLabel,
} from "./format";

interface DeleteSessionModalProps {
  open: boolean;
  orgId: string;
  role: "manager" | "athlete";
  session: ScheduleSessionItem | null;
  todayDate: string;
  onClose: () => void;
  onDeleted: () => void;
}

function getDeleteSessionCopy(session: ScheduleSessionItem | null): {
  title: string;
  description: string;
} {
  if (session?.origin === "free") {
    return {
      title: "Eliminar sesión libre",
      description:
        "Esta acción no se puede deshacer. Si ya tenías resultados registrados en esta sesión libre, también se eliminarán.",
    };
  }
  if (session?.origin === "customized") {
    return {
      title: "Eliminar sesión personalizada",
      description: `Esta acción no se puede deshacer. Se eliminará la sesión personalizada de ${session.athleteLabel ?? "este atleta"} y recibirá una notificación.`,
    };
  }
  return {
    title: "Eliminar sesión de grupo",
    description: `Esta acción no se puede deshacer. Se eliminará la sesión del grupo ${session?.groupName ?? "seleccionado"} y los atletas del grupo recibirán una notificación.`,
  };
}

export function DeleteSessionModal({
  open,
  orgId,
  role,
  session,
  todayDate,
  onClose,
  onDeleted,
}: DeleteSessionModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  function handleSafeClose() {
    if (!deleting) {
      onClose();
    }
  }

  async function handleConfirm() {
    if (!session || deleting) return;
    setError(null);
    setDeleting(true);
    try {
      const result =
        role === "athlete"
          ? await deleteFreeSessionAction(orgId, session.id)
          : await deleteManagerSessionAction(orgId, session.id);

      if (!result.success) {
        setError(result.error);
        return;
      }

      onDeleted();
      onClose();
    } catch (actionError) {
      setError(
        getTrainingActionError(
          actionError,
          "No se pudo eliminar la sesión. Inténtalo de nuevo.",
        ),
      );
    } finally {
      setDeleting(false);
    }
  }

  const copy = getDeleteSessionCopy(session);

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title={copy.title}
      footer={
        <>
          <Button variant="ghost" onClick={handleSafeClose} disabled={deleting}>
            Cancelar
          </Button>
          <Button variant="destructive" onClick={handleConfirm} disabled={deleting}>
            {deleting ? "Eliminando..." : "Confirmar eliminación"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Alert variant="error">{error}</Alert>}

        {session && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-border-subtle bg-surface-overlay px-3 py-2.5">
            <Badge variant={session.sessionType}>
              {SESSION_TYPE_LABELS[session.sessionType]}
            </Badge>
            <Badge variant="neutral">{SESSION_ORIGIN_LABELS[session.origin]}</Badge>
            <span className="font-heading text-label-badge tabular-nums text-text-primary">
              {formatScheduleDateLabel(session.scheduledDate, todayDate)}
            </span>
          </div>
        )}

        <p className="text-body-md text-text-secondary">{copy.description}</p>
      </div>
    </Modal>
  );
}
