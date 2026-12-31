"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { ContactActionResult } from "@/lib/social/actions";

interface ContactActionButtonProps {
  // One of the Server Actions of lib/social/actions.ts, already bound to the other user
  run: () => Promise<ContactActionResult>;
  label: string;
  pendingLabel: string;
  // The variants of Button (it exports no props type)
  variant?: "primary" | "ghost" | "destructive";
}

/**
 * One Contact action (#157). Disabled while it runs (double click, #238); on success the
 * action's revalidatePath("/contacts") reloads the lists, so the row moves on its own.
 */
export function ContactActionButton({ run, label, pendingLabel, variant }: ContactActionButtonProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onClick() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await run();
        if (!result.success) {
          setError(result.error);
        }
      } catch {
        setError("No se pudo completar la acción. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
      <Button variant={variant} size="sm" className="w-full sm:w-auto" disabled={pending} onClick={onClick}>
        {pending ? pendingLabel : label}
      </Button>
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
