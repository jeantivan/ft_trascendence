// What someone may do in a DM (#155): a pure rule, so the DM repository can apply it
// inside the transaction that reads these facts (rule 4 of #238), and tests can
// cover every row. Same shape as chatAccess (events/chat-access.ts).

export type DmAccess = "write" | "read" | "none";

export type DmAccessFacts = {
  // The reader's row in the DM; null if not one of its two participants
  // (a Manager or an Admin too: the Admin only reads a DM through a report, #105)
  participant: { removedAt: Date | null } | null;
  // The two are Contacts with status accepted now
  contactAccepted: boolean;
};

export function dmAccess({ participant, contactAccepted }: DmAccessFacts): DmAccess {
  if (participant === null) {
    return "none";
  }
  // The Contact is gone: the history stays readable (#34). Both checks, because
  // removedAt alone misses cases: when the other deletes their account, the Contact
  // goes with it (cascade) and nothing sets removedAt on this row (note of #399)
  if (participant.removedAt !== null || !contactAccepted) {
    return "read";
  }
  return "write";
}
