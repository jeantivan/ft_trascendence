"use server";

// Server Actions of an Event's chat (#337): post and delete messages. Reading goes
// through GET /api/orgs/<orgId>/events/<eventId>/messages, which a tab calls when a
// realtime notice arrives. Its own file, not events/actions.ts, which the Events
// screens (#327) fill.

import { forbidden, notFound } from "next/navigation";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { eventChatRepository } from "./chat-repository";
import { deleteEventMessageSchema, postEventMessageSchema } from "./schemas";

export type ChatActionResult<T> = { success: true; data: T } | { success: false; error: string };

const CANCELLED = "El Event está cancelado: su chat es de solo lectura";
const READ_ONLY = "Ya no estás en este Event: puedes leer el chat, pero no escribir";

export async function postEventMessageAction(
  orgId: string,
  input: { eventId: string; body: string },
): Promise<ChatActionResult<{ messageId: string }>> {
  const { user } = await requireOrgRole(orgId, ORG_ROLES["eventChat.post"]);
  const parsed = postEventMessageSchema.safeParse(input);
  if (!parsed.success) {
    // A malformed Event id is not a mistake in the form: nothing to find
    if (parsed.error.issues.some((issue) => issue.path[0] === "eventId")) {
      notFound();
    }
    return { success: false, error: parsed.error.issues[0].message };
  }
  const { eventId, body } = parsed.data;
  const result = await eventChatRepository.postMessage(orgId, eventId, user.id, body, new Date());
  if (result.ok) {
    // As a string: JSON has no BigInt
    return { success: true, data: { messageId: result.messageId.toString() } };
  }
  switch (result.reason) {
    case "not-found":
      notFound();
    case "forbidden":
      forbidden();
    case "cancelled":
      return { success: false, error: CANCELLED };
    case "read-only":
      return { success: false, error: READ_ONLY };
  }
}

export async function deleteEventMessageAction(
  orgId: string,
  input: { eventId: string; messageId: string },
): Promise<ChatActionResult<{ changed: boolean }>> {
  // eventChat.moderate also lists the Admin: an Admin outside the club has no
  // membership, so the repository answers not-found. The Admin removes reported
  // messages from the reports panel (#105)
  const { user } = await requireOrgRole(orgId, ORG_ROLES["eventChat.moderate"]);
  const parsed = deleteEventMessageSchema.safeParse(input);
  if (!parsed.success) {
    notFound();
  }
  const { eventId, messageId } = parsed.data;
  const result = await eventChatRepository.deleteMessage(orgId, eventId, user.id, messageId, new Date());
  if (result.ok) {
    return { success: true, data: { changed: result.changed } };
  }
  switch (result.reason) {
    case "not-found":
      notFound();
    case "forbidden":
      forbidden();
  }
}
