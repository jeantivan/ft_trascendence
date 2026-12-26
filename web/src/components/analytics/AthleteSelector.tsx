"use client";

import { type ChangeEvent, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FormField } from "@/components/ui/FormField";
import { Select } from "@/components/ui/Select";
import type { DashboardAthleteOption } from "@/lib/analytics/dashboard-queries";
import { type AnalyticsFilters, buildDashboardHref } from "@/lib/analytics/filters";

export interface AthleteSelectorProps {
  orgId: string;
  athletes: readonly DashboardAthleteOption[];
  selectedAthleteId: string;
  filters?: AnalyticsFilters;
}

/**
 * Builds the Manager dashboard URL preserving the active club, selected athlete, and analytics filters.
 */
export function buildManagerDashboardHref(
  orgId: string,
  athleteId: string,
  filters?: AnalyticsFilters,
): string {
  return buildDashboardHref({ orgId, athleteId, filters });
}

/**
 * Switches the inspected athlete on the Manager dashboard via URL query parameters.
 */
export function AthleteSelector({
  orgId,
  athletes,
  selectedAthleteId,
  filters,
}: AthleteSelectorProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const nextAthleteId = event.target.value;
    if (nextAthleteId === selectedAthleteId) {
      return;
    }

    startTransition(() => {
      router.push(buildManagerDashboardHref(orgId, nextAthleteId, filters));
    });
  }

  return (
    <div className="w-full sm:w-80">
      <FormField label="Atleta" htmlFor="athlete-selector">
        <Select
          id="athlete-selector"
          value={selectedAthleteId}
          disabled={isPending}
          aria-busy={isPending}
          options={athletes.map((athlete) => ({
            value: athlete.id,
            label: athlete.label,
          }))}
          onChange={handleChange}
        />
      </FormField>
    </div>
  );
}
