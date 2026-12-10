import Link from "next/link";
import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { hasEvolutionActivity } from "@/components/analytics/format";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import { ClubSelector } from "@/components/club/ClubSelector";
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
 * Athlete dashboard view showing club selector, KPIs, 6-week volume chart, and weekly table.
 */
export function AthleteDashboardView({
  clubs,
  activeClub,
  hasHealthConsent,
  evolution,
}: AthleteDashboardViewProps) {
  const trainingHref = `/training?orgId=${encodeURIComponent(activeClub.id)}`;
  const hasActivity = hasEvolutionActivity(evolution);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-6">
        <div>
          <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">
            Dashboard
          </h1>
          <p className="mt-1 text-body-sm text-text-secondary">
            {activeClub.name} · Últimas 6 semanas
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <ClubSelector
            clubs={clubs.map((c) => ({ orgId: c.id, name: c.name }))}
            currentOrgId={activeClub.id}
            path="/dashboard"
          />
          <Button variant="ghost" href={trainingHref}>
            Entrenamiento
          </Button>
        </div>
      </header>

      {!hasActivity ? (
        <>
          <EmptyState
            icon="run"
            title="Aún no tienes sesiones registradas"
            description="Registra tu primera sesión completada en Entrenamiento para ver tu volumen semanal, tus sesiones y tu evolución a 6 semanas."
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
    </div>
  );
}
