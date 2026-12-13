import Link from "next/link";
import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { buildClubScopedHref, DashboardShell } from "@/components/analytics/DashboardShell";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import type { DashboardClubOption } from "@/lib/analytics/dashboard-queries";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export type AthleteDashboardViewProps = {
  clubs: DashboardClubOption[];
  activeClub: DashboardClubOption;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution;
};

/**
 * Returns true if any week in the 6-week evolution has completed sessions, volume, or RPE.
 */
export function hasEvolutionActivity(evolution: WeeklyEvolution): boolean {
  return evolution.weeks.some(
    (w) => w.completedSessionsCount > 0 || w.volumeMeters > 0 || w.averageRpe !== null,
  );
}

/**
 * Athlete dashboard view showing club selector, KPIs, 6-week volume chart, and weekly table.
 */
export function AthleteDashboardView({
  clubs,
  activeClub,
  hasHealthConsent,
  evolution,
}: AthleteDashboardViewProps) {
  const trainingHref = buildClubScopedHref("/training", activeClub.id);
  const hasActivity = hasEvolutionActivity(evolution);

  return (
    <DashboardShell
      subtitle={`${activeClub.name} · Últimas 6 semanas`}
      clubs={clubs}
      activeClub={activeClub}
      actions={
        <Button variant="ghost" href={trainingHref}>
          Entrenamiento
        </Button>
      }
    >
      {!hasActivity ? (
        <>
          <EmptyState
            icon="run"
            title="No tienes sesiones completadas en las últimas 6 semanas"
            description="Completa o registra una sesión en Entrenamiento para ver tu volumen semanal, tus sesiones y tu evolución a 6 semanas."
            action={<Button href={trainingHref}>Ir a Entrenamiento</Button>}
          />
          {!hasHealthConsent && (
            <Alert variant="info">
              <p>
                El consentimiento de salud está desactivado. Puedes activarlo en{" "}
                <Link
                  href="/settings?tab=privacidad"
                  className="font-medium text-volt underline underline-offset-4 hover:text-text-primary"
                >
                  Ajustes de privacidad
                </Link>{" "}
                para registrar y consultar tu RPE medio.
              </p>
            </Alert>
          )}
        </>
      ) : (
        <>
          <VolumeAlertBanner volumeTrend={evolution.volumeTrend} />
          <AnalyticsKpiGrid evolution={evolution} hasHealthConsent={hasHealthConsent} />
          <WeeklyVolumeChart
            weeks={evolution.weeks}
            volumeAlertTriggered={evolution.volumeTrend.volumeAlertTriggered}
          />
          <WeeklyEvolutionTable weeks={evolution.weeks} hasHealthConsent={hasHealthConsent} />
        </>
      )}
    </DashboardShell>
  );
}
