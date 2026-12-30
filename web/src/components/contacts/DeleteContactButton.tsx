"use client";

import { useState, useTransition } from "react";
import { formatRunnerNick } from "@/components/club/member-label";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { deleteContactAction } from "@/lib/social/actions";
import type { ContactListItem } from "@/lib/social/contact-list-queries";

/**
 * Deletes an accepted Contact after a Modal confirmation (#157), as the expel of ClubMembersSection.
 * The DM stays readable for both (#34): the ticket's "se cortarán los DM" means no new messages.
 */
export function DeleteContactButton({ contact, className }: { contact: ContactListItem; className?: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    // Not while the action runs: the answer would land on a closed Modal
    if (pending) return;
    setError(null);
    setOpen(false);
  }

  function confirmDelete() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await deleteContactAction({ userId: contact.id });
        if (result.success) {
          setOpen(false);
        } else {
          setError(result.error);
        }
      } catch {
        setError("No se pudo borrar el contacto. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <>
      <Button variant="destructive" size="sm" className={className} onClick={() => setOpen(true)}>
        Borrar
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="Borrar contacto"
        footer={
          <>
            <Button variant="ghost" disabled={pending} onClick={close}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={pending} onClick={confirmDelete}>
              {pending ? "Borrando..." : "Borrar contacto"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <Alert variant="error">{error}</Alert>}
          <p className="wrap-anywhere text-text-primary">
            ¿Seguro que quieres borrar a <strong>{formatRunnerNick(contact.nick)}</strong> de tus contactos?
          </p>
          <p className="text-body-sm text-text-secondary">Ya no podréis escribiros; el historial seguirá visible para los dos.</p>
        </div>
      </Modal>
    </>
  );
}
