"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { organizationRepository } from "@/lib/org/organization-repository";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { clubDateTimeToUtc } from "@/lib/time/club-time";
import { eventRepository } from "./event-repository";
import { createEventSchema, type CreateEventInput } from "./schemas";

// The text the UI shows for each reason, agreed with the team (#347). Record needs
// every key: a reason without its text does not compile
const REASON_MESSAGES: Record<"starts-in-the-past" | "invalid-session", string> = {
  "starts-in-the-past": "No está permitido introducir horas ni fechas pasadas",
  "invalid-session": "Elige una Template Session de un Group de tu club",
};

// What the form receives: a failure already as the text to show
export type CreateEventActionResult = { ok: true; eventId: string } | { ok: false; error: string };

// Creating is the only action whose orgId comes from the browser: there is no
// Event yet to take the club from. requireOrgRole checks it against the database
export async function createEventAction(
  orgId: string,
  input: CreateEventInput,
): Promise<CreateEventActionResult> {
  // The role first: someone outside the club never sees the validation messages
  const { user } = await requireOrgRole(orgId, ORG_ROLES["event.write"]);
  // The type does not protect the server: anyone can call a Server Action with anything
  const parsed = createEventSchema.safeParse(input);
  if (!parsed.success) {
    // The first problem, with the schema's text, as in auth/register.ts
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos introducidos" };
  }
  const data = parsed.data;
  const organization = await organizationRepository.findById(orgId);
  if (!organization) {
    notFound();
  }
  const result = await eventRepository.createEvent(
    orgId,
    user.id,
    { ...data, startsAt: clubDateTimeToUtc(data.startsAt, organization.timezone) },
    new Date(),
  );
  // Nothing changed: nothing to refresh
  if (!result.ok) {
    return { ok: false, error: REASON_MESSAGES[result.reason] };
  }
  revalidatePath("/events");
  return result;
}
