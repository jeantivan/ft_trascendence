import Link from "next/link";
import { AnalyticsDashboardBody } from "@/components/analytics/AnalyticsDashboardBody";
import { AnalyticsFiltersBar } from "@/components/analytics/AnalyticsFiltersBar";
import { buildClubScopedHref, DashboardShell } from "@/components/analytics/DashboardShell";
import { ExportAnalyticsButton } from "@/components/analytics/ExportAnalyticsButton";
import {
  formatAnalyticsPeriodLabel,
  hasEvolutionActivity,
} from "@/components/analytics/format";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import type { DashboardClubOption } from "@/lib/analytics/dashboard-queries";
import {
  type AnalyticsFilters,
  buildDashboardHref,
  getDefaultAnalyticsFilters,
  hasActiveAnalyticsFilters,
} from "@/lib/analytics/filters";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export type AthleteDashboardViewProps = {
  clubs: DashboardClubOption[];
  activeClub: DashboardClubOption;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution;
  filters?: AnalyticsFilters;
  filterError?: string | null;
};

/**
 * Athlete dashboard view showing club selector, filters bar, KPIs, interactive charts, and weekly table.
 */
export function AthleteDashboardView({
  clubs,
  activeClub,
  hasHealthConsent,
  evolution,
  filters = getDefaultAnalyticsFilters(),
  filterError = null,
}: AthleteDashboardViewProps) {
  const trainingHref = buildClubScopedHref("/training", activeClub.id);
  const hasActivity = hasEvolutionActivity(evolution);
  const hasActiveFilters = hasActiveAnalyticsFilters(filters);
  const resetHref = buildDashboardHref({
    orgId: activeClub.id,
    filters: getDefaultAnalyticsFilters(),
  });

  return (
    <DashboardShell
      subtitle={`${activeClub.name} · ${formatAnalyticsPeriodLabel(filters)}`}
      clubs={clubs}
      activeClub={activeClub}
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <ExportAnalyticsButton orgId={activeClub.id} filters={filters} />
          <Button variant="ghost" href={trainingHref}>
            Entrenamiento
          </Button>
        </div>
      }
    >
      <AnalyticsFiltersBar orgId={activeClub.id} filters={filters} />

      {filterError && (
        <Alert variant="error">
          <p>{filterError}</p>
        </Alert>
      )}

      {!hasActivity ? (
        <>
          <EmptyState
            icon="run"
            live={hasActiveFilters}
            title={
              hasActiveFilters
                ? "No hay sesiones completadas con los filtros actuales"
                : "No tienes sesiones completadas en las últimas 6 semanas"
            }
            description={
              hasActiveFilters
                ? "Prueba a cambiar el rango de fechas o el tipo de sesión, o restablece los filtros para volver a las últimas 6 semanas."
                : "Completa o registra una sesión en Entrenamiento para ver tu volumen semanal, tus sesiones y tu evolución a 6 semanas."
            }
            action={
              hasActiveFilters ? (
                <Button href={resetHref}>Restablecer filtros</Button>
              ) : (
                <Button href={trainingHref}>Ir a Entrenamiento</Button>
              )
            }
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
        <AnalyticsDashboardBody
          evolution={evolution}
          hasHealthConsent={hasHealthConsent}
          orgId={activeClub.id}
          filters={filters}
          viewerRole="athlete"
        />
      )}
    </DashboardShell>
  );
}
