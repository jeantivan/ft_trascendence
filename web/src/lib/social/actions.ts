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
