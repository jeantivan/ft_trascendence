"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";
import { notify } from "@/lib/notifications/notify";
import { requireAuth } from "@/lib/permissions/require-auth";
import { ContactService } from "./contact-service";
import { ContactAlreadyExistsError, ContactForbiddenError, ContactNotFoundError } from "./errors";
import { PrismaContactRepository } from "./prisma-contact-repository";

// Not exported: a "use server" file may only export async functions
const requestContactSchema = z.strictObject({ targetId: z.guid() });

const contactService = new ContactService(new PrismaContactRepository(), notify);

export type RequestContactActionResult = { success: true } | { success: false; error: string };

// The requester is the session's user: the input only says whom to ask
export async function requestContactAction(input: { targetId: string }): Promise<RequestContactActionResult> {
  // Outside try/catch: requireAuth, notFound() and forbidden() end by throwing a Next signal
  const user = await requireAuth();
  const parsed = requestContactSchema.safeParse(input);
  if (!parsed.success) {
    // Not a uuid: the same 404 as a user you cannot see
    notFound();
  }
  try {
    await contactService.request(user.id, parsed.data.targetId);
  } catch (error) {
    if (error instanceof ContactForbiddenError) {
      forbidden();
    }
    if (error instanceof ContactNotFoundError) {
      notFound();
    }
    if (error instanceof ContactAlreadyExistsError) {
      return { success: false, error: error.message };
    }
    throw error;
  }
  revalidatePath("/contacts");
  return { success: true };
}

// The other user of the request or Contact: who acts is always the session's user
const otherUserSchema = z.strictObject({ userId: z.guid() });

export type ContactActionResult = { success: true } | { success: false; error: string };

// The session's user accepts a request that userId sent them
export async function acceptContactAction(input: { userId: string }): Promise<ContactActionResult> {
  return actOnContact(input, REQUEST_GONE, (me, other) => contactService.accept(me, other));
}

// The session's user says no to a request that userId sent them
export async function rejectContactAction(input: { userId: string }): Promise<ContactActionResult> {
  return actOnContact(input, REQUEST_GONE, (me, other) => contactService.reject(me, other));
}

// The session's user takes back the request they sent to userId
export async function cancelContactAction(input: { userId: string }): Promise<ContactActionResult> {
  return actOnContact(input, REQUEST_GONE, (me, other) => contactService.cancel(me, other));
}

// The session's user deletes their accepted Contact with userId; it cuts their DM
export async function deleteContactAction(input: { userId: string }): Promise<ContactActionResult> {
  return actOnContact(input, CONTACT_GONE, (me, other) => contactService.remove(me, other));
}

// What the button shows when the service finds nothing to change
const REQUEST_GONE = "La solicitud ya no existe";
const CONTACT_GONE = "Ya no sois Contacts";

// Same door for the four: session, input, and the answer for the button
async function actOnContact(
  input: { userId: string },
  goneMessage: string,
  run: (me: string, other: string) => Promise<void>,
): Promise<ContactActionResult> {
  const user = await requireAuth();
  const parsed = otherUserSchema.safeParse(input);
  if (!parsed.success) {
    notFound();
  }
  try {
    await run(user.id, parsed.data.userId);
  } catch (error) {
    // Already done on another tab, or a double click: a message, not a 404 page
    if (error instanceof ContactNotFoundError) {
      return { success: false, error: goneMessage };
    }
    throw error;
  }
  revalidatePath("/contacts");
  return { success: true };
}
