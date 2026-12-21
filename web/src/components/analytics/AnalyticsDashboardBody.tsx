import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import type { AnalyticsViewerRole } from "@/components/analytics/format";
import { SessionTypeDistributionChart } from "@/components/analytics/SessionTypeDistributionChart";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyPaceRpeChart } from "@/components/analytics/WeeklyPaceRpeChart";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import type { AnalyticsFilters } from "@/lib/analytics/filters";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export interface AnalyticsDashboardBodyProps {
  evolution: WeeklyEvolution;
  hasHealthConsent: boolean;
  orgId: string;
  athleteId?: string;
  filters: AnalyticsFilters;
  viewerRole?: AnalyticsViewerRole;
  athleteLabel?: string;
}

/**
 * Shared analytics stack (Volume Alert, KPI grid, bar chart, pace/RPE line chart,
 * SessionType donut chart, and weekly table) reused across Athlete and Manager `/dashboard` views.
 */
export function AnalyticsDashboardBody({
  evolution,
  hasHealthConsent,
  orgId,
  athleteId,
  filters,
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
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <WeeklyVolumeChart
            weeks={evolution.weeks}
            volumeAlertTriggered={evolution.volumeTrend.volumeAlertTriggered}
            hasHealthConsent={hasHealthConsent}
            filters={filters}
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <SessionTypeDistributionChart
            bySessionType={evolution.bySessionType}
            orgId={orgId}
            athleteId={athleteId}
            filters={filters}
          />
        </div>
      </div>
      <WeeklyPaceRpeChart
        weeks={evolution.weeks}
        hasHealthConsent={hasHealthConsent}
        viewerRole={viewerRole}
      />
      <WeeklyEvolutionTable
        weeks={evolution.weeks}
        hasHealthConsent={hasHealthConsent}
      />
    </>
  );
}
