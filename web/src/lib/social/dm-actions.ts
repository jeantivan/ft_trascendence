"use server";

// Server Action of a DM (#155): post a message. Reading goes through
// GET /api/dms/<conversationId>/messages, which a tab calls when a DM notice
// arrives. Same shape as postEventMessageAction (events/chat-actions.ts).

import { notFound } from "next/navigation";
import { z } from "zod";
import type { ChatActionResult } from "@/lib/events/chat-actions";
import { messageBodySchema } from "@/lib/events/schemas";
import { idSchema } from "@/lib/org/schemas";
import { requireAuth } from "@/lib/permissions/require-auth";
import { dmRepository } from "./prisma-dm-repository";

// Not exported: a "use server" file may only export async functions
const postDmMessageSchema = z.object({ conversationId: idSchema, body: messageBodySchema });

// No longer Contacts (row 21 of #238): a text and not forbidden(), so the chat stays
// on screen with its history, as READ_ONLY does in the Event chat
const NOT_A_CONTACT = "No eres contacto de este usuario";

export async function postDmMessageAction(input: {
  conversationId: string;
  body: string;
}): Promise<ChatActionResult<{ messageId: string }>> {
  // Outside any try/catch: requireAuth and notFound() end by throwing a Next signal
  const user = await requireAuth();
  const parsed = postDmMessageSchema.safeParse(input);
  if (!parsed.success) {
    // A malformed DM id is not a mistake in the form: nothing to find
    if (parsed.error.issues.some((issue) => issue.path[0] === "conversationId")) {
      notFound();
    }
    return { success: false, error: parsed.error.issues[0].message };
  }
  const { conversationId, body } = parsed.data;
  const result = await dmRepository.postMessage(conversationId, user.id, body, new Date());
  if (result.ok) {
    // As a string: JSON has no BigInt
    return { success: true, data: { messageId: result.messageId.toString() } };
  }
  switch (result.reason) {
    case "not-found":
      notFound();
    case "read-only":
      return { success: false, error: NOT_A_CONTACT };
  }
}
