"use client";

// "Denunciar" button of one message (#442). It only needs the message id, so the Event chat
// and the DM (#157) use the same component; the Admin decides in /admin/reports (#105)

import { unstable_rethrow } from "next/navigation";
import { useState } from "react";
import { reasonLabel } from "@/components/admin/report-labels";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { RadioGroup } from "@/components/ui/RadioGroup";
import { MessageReportReason } from "@/generated/prisma/enums";
import { reportMessageAction } from "@/lib/social/report-actions";

// The closed list of the schema, in its order, with the labels of the Admin panel
const REASON_OPTIONS = Object.values(MessageReportReason).map((reason) => ({
  value: reason,
  label: reasonLabel(reason),
}));

type Props = {
  messageId: string;
};

export function ReportMessageButton({ messageId }: Props) {
  const [open, setOpen] = useState(false);
  // "" while no reason is chosen: none comes checked, so nobody reports "Acoso" by mistake
  const [reason, setReason] = useState("");
  // Local state: a reload shows "Denunciar" again, and the server answers "Ya has denunciado"
  const [reported, setReported] = useState(false);
  // Rule 1 of #238: while it is true, "Enviar denuncia" is disabled, so a double click sends once
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function closeModal() {
    // Escape, the backdrop and "Cancelar" do nothing while the answer is on its way
    if (sending) return;
    setOpen(false);
    // Opening it again starts clean: no reason checked and no old error
    setReason("");
    setError(null);
  }

  async function handleSubmit() {
    // The error of the last try goes while this one is sent, as handleSubmit in EventChat
    setError(null);
    setSending(true);
    try {
      const result = await reportMessageAction({ messageId, reason });
      if (result.success) {
        setOpen(false);
        setReported(true);
      } else {
        setError(result.error);
      }
    } catch (err) {
      // First: lets the redirect to the login and notFound() through, as handleDelete in EventChat
      unstable_rethrow(err);
      setError("No se pudo enviar la denuncia. Inténtalo de nuevo.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        className="h-auto min-h-0 px-2 py-1 text-body-sm sm:px-2"
        disabled={reported}
        onClick={() => setOpen(true)}
      >
        {reported ? "Denunciado" : "Denunciar"}
      </Button>
      <Modal
        open={open}
        onClose={closeModal}
        title="Denunciar mensaje"
        footer={
          <>
            <Button variant="ghost" disabled={sending} onClick={closeModal}>
              Cancelar
            </Button>
            <Button disabled={reason === "" || sending} onClick={() => void handleSubmit()}>
              {sending ? "Enviando..." : "Enviar denuncia"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-text-primary">Elige un motivo. Un Admin revisará el mensaje y decidirá si lo retira.</p>
          <RadioGroup
            options={REASON_OPTIONS}
            value={reason}
            onValueChange={setReason}
            disabled={sending}
            aria-label="Motivo de la denuncia"
          />
          {error && <Alert variant="error">{error}</Alert>}
        </div>
      </Modal>
    </>
  );
}
