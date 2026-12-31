"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { deleteGroupAction } from "@/lib/org/group-actions";
import type { GroupDetail } from "@/lib/org/group-repository";

const STALE_NOTICE =
  "No se pudo completar la acción: puede que el grupo ya no exista. Se ha actualizado la lista.";

function formatGroupMeta(group: GroupDetail): string {
  const members = `${group.memberCount} ${group.memberCount === 1 ? "Athlete" : "Athletes"}`;
  return [group.level, group.objective, members].filter(Boolean).join(" · ");
}

// Compact list of a club's Groups inside AdminClubsSection, with read and delete only (#324)
export function AdminClubGroupsSection({
  orgId,
  clubName,
  groups,
}: {
  orgId: string;
  clubName: string;
  groups: GroupDetail[];
}) {
  const [confirmTarget, setConfirmTarget] = useState<GroupDetail | null>(null);
  const [feedback, setFeedback] = useState<{ variant: "success" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function handleDelete() {
    if (!confirmTarget || pending) return;
    const targetId = confirmTarget.id;
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await deleteGroupAction(orgId, targetId);
        if (result.success) {
          setFeedback({ variant: "success", text: "Grupo eliminado." });
        } else {
          setFeedback({ variant: "error", text: result.error });
          router.refresh();
        }
      } catch {
        setFeedback({ variant: "error", text: STALE_NOTICE });
        router.refresh();
      } finally {
        setConfirmTarget(null);
      }
    });
  }

  return (
    <section aria-label={`Grupos de ${clubName}`} className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h4 className="font-heading text-body-md font-semibold text-text-primary">Grupos</h4>
        <Badge variant="neutral">{groups.length}</Badge>
      </div>

      {feedback && <Alert variant={feedback.variant}>{feedback.text}</Alert>}

      {groups.length === 0 ? (
        <Alert variant="info">Este club no tiene grupos actualmente.</Alert>
      ) : (
        <ul className="divide-y divide-border-subtle rounded border border-border-subtle bg-surface-overlay px-4">
          {groups.map((group) => (
            <li
              key={group.id}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="wrap-anywhere text-body-sm font-medium text-text-primary">{group.name}</span>
                <span className="wrap-anywhere text-body-sm text-text-secondary">{formatGroupMeta(group)}</span>
              </div>
              <Button
                variant="destructive"
                size="sm"
                className="w-full sm:w-auto sm:shrink-0"
                disabled={pending}
                aria-label={`Eliminar grupo ${group.name}`}
                onClick={() => {
                  setFeedback(null);
                  setConfirmTarget(group);
                }}
              >
                Eliminar
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={confirmTarget !== null}
        onClose={() => !pending && setConfirmTarget(null)}
        title="Eliminar grupo"
        footer={
          <>
            <Button variant="ghost" disabled={pending} onClick={() => setConfirmTarget(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={pending} onClick={handleDelete}>
              {pending ? "Eliminando..." : "Eliminar"}
            </Button>
          </>
        }
      >
        {confirmTarget && (
          <p className="text-body-md text-text-secondary">
            ¿Eliminar el grupo <span className="font-medium text-text-primary">{confirmTarget.name}</span>? Se quitará a
            sus Athletes del grupo. Esta acción no se puede deshacer.
          </p>
        )}
      </Modal>
    </section>
  );
}
