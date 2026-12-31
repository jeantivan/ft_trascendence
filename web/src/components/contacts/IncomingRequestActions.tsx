"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { acceptContactAction, rejectContactAction, type ContactActionResult } from "@/lib/social/actions";

/**
 * Accept and Reject of one received request (#157). One pending state for both: while either
 * runs, both are disabled (#238), and one error under the two buttons keeps them aligned.
 */
export function IncomingRequestActions({ userId }: { userId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Which one runs, only for its "...ando" text
  const [running, setRunning] = useState<"accept" | "reject" | null>(null);

  function answer(choice: "accept" | "reject") {
    if (pending) return;
    setError(null);
    setRunning(choice);
    startTransition(async () => {
      try {
        const action = choice === "accept" ? acceptContactAction : rejectContactAction;
        const result: ContactActionResult = await action({ userId });
        if (!result.success) {
          setError(result.error);
        }
      } catch {
        setError("No se pudo completar la acción. Inténtalo de nuevo.");
      }
      setRunning(null);
    });
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
        <Button size="sm" disabled={pending} onClick={() => answer("accept")}>
          {running === "accept" ? "Aceptando..." : "Aceptar"}
        </Button>
        <Button variant="ghost" size="sm" disabled={pending} onClick={() => answer("reject")}>
          {running === "reject" ? "Rechazando..." : "Rechazar"}
        </Button>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
