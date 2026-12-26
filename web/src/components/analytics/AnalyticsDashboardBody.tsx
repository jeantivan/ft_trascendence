import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { ExportAnalyticsButton } from "@/components/analytics/ExportAnalyticsButton";
import type { AnalyticsViewerRole } from "@/components/analytics/format";
import { SessionTypeDistributionChart } from "@/components/analytics/SessionTypeDistributionChart";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyPaceRpeChart } from "@/components/analytics/WeeklyPaceRpeChart";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import { Card } from "@/components/ui/Card";
import type { AnalyticsDashboardTarget } from "@/lib/analytics/filters";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export interface AnalyticsDashboardBodyProps extends AnalyticsDashboardTarget {
  evolution: WeeklyEvolution;
  hasHealthConsent: boolean;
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
      <Card
        as="section"
        aria-labelledby="analytics-export-heading"
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h2
            id="analytics-export-heading"
            className="font-heading text-headline-sm text-text-primary"
          >
            Exportar métricas
          </h2>
          <p className="mt-1 text-body-sm text-text-secondary">
            Descarga las métricas del periodo y filtros activos en CSV o JSON.
          </p>
        </div>
        <ExportAnalyticsButton
          orgId={orgId}
          athleteId={athleteId}
          filters={filters}
        />
      </Card>
    </>
  );
}
