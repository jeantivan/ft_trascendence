"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import type { ClubResourceItem } from "@/lib/club-resources/queries";
import { ClubResourceUpload, SESSION_EXPIRED } from "./ClubResourceUpload";
import { formatDate } from "./request-status";
import { formatFileSize } from "./resource-format";

interface ClubResourcesSectionProps {
  orgId: string;
  resources: ClubResourceItem[];
  // A Manager of the club. Only for what is shown: the API checks the role again
  canManage: boolean;
}

/**
 * The Club Resources (PDFs) of a club, for every member (#415).
 */
export function ClubResourcesSection({ orgId, resources, canManage }: ClubResourcesSectionProps) {
  const router = useRouter();
  // The resource the Modal asks about, or null when it is closed
  const [target, setTarget] = useState<ClubResourceItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The only error of the section, for the upload and the deletion: the last one replaces
  // the previous (#431). Here and not in the row: "already gone" must outlive its row
  const [error, setError] = useState<string | null>(null);

  function openConfirm(resource: ClubResourceItem) {
    setError(null);
    setTarget(resource);
  }

  function closeConfirm() {
    if (deleting) return;
    setTarget(null);
  }

  async function confirmDelete() {
    if (!target || deleting) return;

    setDeleting(true);
    let status = 0; // Stays 0 if no answer arrives: fetch throws
    try {
      const response = await fetch(`/api/orgs/${orgId}/resources/${target.id}`, { method: "DELETE" });
      status = response.status;
    } catch {
      // The message below covers it
    }
    setDeleting(false);
    setTarget(null);

    if (status !== 200 && status !== 404) {
      setError(status === 401 ? SESSION_EXPIRED : "No se pudo borrar el recurso. Inténtalo de nuevo.");
      return;
    }
    if (status === 404) {
      // Another Manager was faster
      setError("Ese recurso ya no existe.");
    }
    router.refresh();
  }

  return (
    <Card as="section" aria-labelledby="club-resources-heading" className="flex flex-col gap-4">
      <h2 id="club-resources-heading" className="font-heading text-headline-md text-text-primary">
        Recursos del club
      </h2>

      {canManage && <ClubResourceUpload orgId={orgId} onErrorChange={setError} />}

      {error && <Alert variant="error">{error}</Alert>}

      {resources.length === 0 ? (
        <EmptyState
          size="sm"
          variant="plain"
          title={
            canManage
              ? "Aún no hay recursos. Sube un PDF para compartirlo con el club."
              : "Tu club aún no ha compartido recursos."
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {resources.map((resource) => {
            const fileHref = `/api/orgs/${orgId}/resources/${resource.id}`;

            return (
              <li
                key={resource.id}
                className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  {/* A name of 200 characters may have no spaces: break it anywhere */}
                  <span className="font-medium wrap-anywhere text-text-primary">{resource.name}</span>
                  <p className="text-body-sm text-text-secondary">
                    {`${formatFileSize(resource.sizeBytes)} · ${formatDate(resource.createdAt)}`}
                  </p>
                </div>

                {/* Files, not pages: target and download leave the click to the browser, and
                    without prefetch Next does not ask for every PDF of the list in advance */}
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
                  <Button variant="ghost" size="sm" href={fileHref} target="_blank" prefetch={false}>
                    Ver
                  </Button>
                  <Button variant="ghost" size="sm" href={`${fileHref}?download=1`} download prefetch={false}>
                    Descargar
                  </Button>
                  {canManage && (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="col-span-2 sm:col-span-1"
                      onClick={() => openConfirm(resource)}
                    >
                      Borrar
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <Modal
          open={target !== null}
          onClose={closeConfirm}
          title="¿Borrar este recurso?"
          footer={
            <>
              <Button variant="ghost" disabled={deleting} onClick={closeConfirm}>
                Cancelar
              </Button>
              <Button variant="destructive" disabled={deleting} onClick={confirmDelete}>
                {deleting ? "Borrando..." : "Borrar"}
              </Button>
            </>
          }
        >
          <p className="wrap-anywhere text-text-primary">
            {`Se borrará «${target?.name ?? ""}» para todos los miembros del club.`}
          </p>
        </Modal>
      )}
    </Card>
  );
}
