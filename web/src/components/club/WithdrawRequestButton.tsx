"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { withdrawRequestAction, type MembershipRequestActionResult } from "@/lib/org/actions";

// Withdraws the user's own pending request (#218)
export function WithdrawRequestButton({ requestId }: { requestId: string }) {
  const [state, action, pending] = useActionState<MembershipRequestActionResult | null, FormData>(
    withdrawRequestAction,
    null,
  );

  return (
    <form action={action} className="flex w-full flex-col gap-2 sm:w-auto">
      {state && !state.success && <Alert variant="error">{state.error}</Alert>}
      <input type="hidden" name="requestId" value={requestId} />
      <Button type="submit" variant="ghost" size="sm" className="w-full sm:w-auto" disabled={pending}>
        {pending ? "Retirando..." : "Retirar"}
      </Button>
    </form>
  );
}
