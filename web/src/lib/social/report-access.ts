import type { Prisma } from "@/generated/prisma/client";
import { chatAccess } from "@/lib/events/chat-access";
import { normalizeId } from "@/lib/org/schemas";
import { prisma } from "@/lib/prisma";
import { orderedPair } from "./contact-pair";
import { dmAccess } from "./dm-access";

// none: the user cannot read the message now, or it does not exist (404).
// own: the user wrote it. ok: the user may report it
export type ReportAccess = "ok" | "own" | "none";

// Who may report a message (#156): whoever can read it now, in a read-only chat too
// (Marta on #156: chatAccess or dmAccess give read or write), and never its author.
// Only reads: the caller reports afterwards, in another transaction.
// Known limit: someone who loses access between this read and the report still reports
export async function readReportAccess(
  messageId: bigint,
  userId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<ReportAccess> {
  // Postgres keeps uuids in lower case; the comparisons below are in JavaScript
  const me = normalizeId(userId);
  const message = await db.message.findUnique({
    where: { id: messageId },
    select: {
      authorId: true,
      conversation: {
        select: {
          kind: true,
          event: { select: { orgId: true, cancelledAt: true } },
          // A DM has two rows; an Event chat one per admitted Athlete
          participants: { select: { userId: true, removedAt: true } },
        },
      },
    },
  });
  if (message === null) {
    return "none";
  }
  const { kind, event, participants } = message.conversation;
  const participant = participants.find((p) => p.userId === me) ?? null;
  let access: "write" | "read" | "none" = "none";
  if (kind === "dm") {
    // No other row: the other deleted their account, and the Contact went with it
    const other = participants.find((p) => p.userId !== me);
    let contactAccepted = false;
    if (participant !== null && other !== undefined) {
      const contact = await db.contact.findUnique({
        where: { userA_userB: orderedPair(me, other.userId) },
        select: { status: true },
      });
      contactAccepted = contact?.status === "accepted";
    }
    access = dmAccess({ participant, contactAccepted });
  } else if (event !== null) {
    const membership = await db.membership.findUnique({
      where: { userId_orgId: { userId: me, orgId: event.orgId } },
      select: { role: true },
    });
    access = chatAccess({ role: membership?.role ?? null, participant, cancelled: event.cancelledAt !== null });
  }
  if (access === "none") {
    return "none";
  }
  return message.authorId === me ? "own" : "ok";
}
