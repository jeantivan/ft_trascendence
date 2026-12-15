import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import type { AnalyticsViewerRole } from "@/components/analytics/format";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export interface AnalyticsDashboardBodyProps {
  evolution: WeeklyEvolution;
  hasHealthConsent: boolean;
  viewerRole?: AnalyticsViewerRole;
  athleteLabel?: string;
}

/**
 * Shared 6-week analytics stack (Volume Alert, KPI grid, bar chart, weekly table)
 * reused across Athlete and Manager `/dashboard` views.
 */
export function AnalyticsDashboardBody({
  evolution,
  hasHealthConsent,
  viewerRole = "athlete",
  athleteLabel,
}: AnalyticsDashboardBodyProps) {
  return (
    <>
      <VolumeAlertBanner
        volumeTrend={evolution.volumeTrend}
        viewerRole={viewerRole}
        athleteLabel={athleteLabel}
      />
      <AnalyticsKpiGrid
        evolution={evolution}
        hasHealthConsent={hasHealthConsent}
        viewerRole={viewerRole}
      />
      <WeeklyVolumeChart
        weeks={evolution.weeks}
        volumeAlertTriggered={evolution.volumeTrend.volumeAlertTriggered}
      />
      <WeeklyEvolutionTable weeks={evolution.weeks} hasHealthConsent={hasHealthConsent} />
    </>
  );
}
