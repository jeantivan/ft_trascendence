"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { dismissReportAction, withdrawMessageAction } from "@/lib/admin/actions";
import type { DecideReportsResult } from "@/lib/social/message-report-repository";

// The two decisions on a reported message (#105). Both close every report of the message and
// tell the people involved. Withdrawing asks first. A decision that goes through leaves the
// page for the list, so only refusals show here
function refusalText(state: DecideReportsResult | null): string | null {
  if (state === null || state.ok) return null;
  return state.reason === "already-decided"
    ? "Otro administrador ya ha decidido sobre este mensaje."
    : "Este mensaje ya no tiene denuncias pendientes.";
}

export function ReportDecisionForm({ messageId }: { messageId: string }) {
  const [dismissState, dismissAction, dismissing] = useActionState<DecideReportsResult | null, FormData>(
    dismissReportAction,
    null,
  );
  const [withdrawState, withdrawAction, withdrawing] = useActionState<DecideReportsResult | null, FormData>(
    withdrawMessageAction,
    null,
  );
  const [confirming, setConfirming] = useState(false);
  const busy = dismissing || withdrawing;
  const message = !busy && (refusalText(withdrawState) ?? refusalText(dismissState));

  return (
    <div className="flex flex-col gap-4">
      {message && <Alert variant="error">{message}</Alert>}

      <div className="grid grid-cols-2 gap-2 sm:flex">
        <form action={dismissAction} className="w-full sm:w-auto">
          <input type="hidden" name="messageId" value={messageId} />
          <Button type="submit" variant="ghost" size="sm" className="w-full sm:w-auto" disabled={busy}>
            {dismissing ? "Desestimando..." : "Desestimar denuncias"}
          </Button>
        </form>
        <Button variant="destructive" size="sm" className="w-full sm:w-auto" disabled={busy} onClick={() => setConfirming(true)}>
          {withdrawing ? "Retirando..." : "Retirar mensaje"}
        </Button>
      </div>

      <Modal open={confirming} onClose={() => setConfirming(false)} title="¿Retirar este mensaje?">
        <form action={withdrawAction} onSubmit={() => setConfirming(false)} className="flex flex-col gap-4">
          <p className="text-text-secondary">
            El mensaje deja de verse en la conversación. Se avisa a quienes lo denunciaron y a su autor, con el
            apartado 7 de los Términos y cómo recurrir.
          </p>
          <input type="hidden" name="messageId" value={messageId} />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <Button variant="ghost" size="sm" className="w-full sm:w-auto" onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" size="sm" className="w-full sm:w-auto">
              Retirar
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
