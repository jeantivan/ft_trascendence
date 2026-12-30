"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { answerInvitationAction, type MembershipRequestActionResult } from "@/lib/org/actions";

// Accepts or rejects one invitation. Both buttons send the same form; `decision` says which
export function InvitationAnswerButtons({ requestId }: { requestId: string }) {
  const [state, action, pending] = useActionState<MembershipRequestActionResult | null, FormData>(
    answerInvitationAction,
    null,
  );

  return (
    <form action={action} className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0">
      {state && !state.success && <Alert variant="error">{state.error}</Alert>}
      <input type="hidden" name="requestId" value={requestId} />
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button type="submit" name="decision" value="accept" size="sm" className="w-full sm:w-auto" disabled={pending}>
          Aceptar
        </Button>
        <Button
          type="submit"
          name="decision"
          value="reject"
          variant="ghost"
          size="sm"
          className="w-full sm:w-auto"
          disabled={pending}
        >
          Rechazar
        </Button>
      </div>
    </form>
  );
}
