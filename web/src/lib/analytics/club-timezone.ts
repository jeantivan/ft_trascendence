// Resolves an Organization's IANA timezone and computes club-calendar bounds for
// analytics queries (#145, #363). Preserves the shared error contract: an invalid
// date fails before hitting Postgres, a missing club names only orgId, and an Intl
// RangeError is wrapped with orgId without leaking Athlete data.

import type { Prisma } from "@/generated/prisma/client";
import { isDbId } from "@/lib/permissions/is-db-id";

export async function withClubTimezone<T>(
  orgId: string,
  date: Date,
  db: Prisma.TransactionClient,
  compute: (timezone: string) => T,
): Promise<T> {
  // Checked first: Intl throws RangeError for an invalid date too, and the catch
  // below would blame the club's time zone for the caller's date
  if (Number.isNaN(date.getTime())) {
    throw new TypeError("Invalid date");
  }
  if (!isDbId(orgId)) {
    throw new Error(`Organization ${orgId} not found`);
  }

  const organization = await db.organization.findUnique({
    where: { id: orgId },
    select: { timezone: true },
  });
  // The caller decides what a failure means (#143): nothing is swallowed here.
  // The message carries the club id only, never data about the Athlete
  if (!organization) {
    throw new Error(`Organization ${orgId} not found`);
  }

  try {
    return compute(organization.timezone);
  } catch (error) {
    // Intl's RangeError names the zone but not the club: callers need to know which one
    if (error instanceof RangeError) {
      throw new Error(`Organization ${orgId} has an invalid timezone`, { cause: error });
    }
    throw error;
  }
}
