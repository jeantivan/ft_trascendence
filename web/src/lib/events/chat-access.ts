// What someone may do in the chat of an Event (#337), as agreed in #147 (answers a
// and b): a pure rule, so the chat repository can apply it inside the transaction
// that reads these facts under lock (rule 4 of #238), and tests can cover every row.

import type { MembershipRole } from "@/generated/prisma/client";

export type ChatAccess = "write" | "read" | "none";

export type ChatAccessFacts = {
  // Club role now; null if no longer a member (an Admin outside the club too:
  // the Admin only reads a chat through a report, #105)
  role: MembershipRole | null;
  // The Athlete's row in the chat; null if never admitted. Managers need none
  participant: { removedAt: Date | null } | null;
  cancelled: boolean;
};

export function chatAccess({ role, participant, cancelled }: ChatAccessFacts): ChatAccess {
  if (role === null) {
    return "none";
  }
  if (role === "athlete") {
    if (participant === null) {
      return "none";
    }
    // Withdrew or was expelled: keeps reading the history, like in DMs (CONTEXT.md)
    if (participant.removedAt !== null) {
      return "read";
    }
  }
  // A cancelled Event keeps its chat read only, for the Manager too (CONTEXT.md)
  return cancelled ? "read" : "write";
}
