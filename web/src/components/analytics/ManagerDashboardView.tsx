import { AnalyticsDashboardBody } from "@/components/analytics/AnalyticsDashboardBody";
import { AnalyticsFiltersBar } from "@/components/analytics/AnalyticsFiltersBar";
import { AthleteSelector } from "@/components/analytics/AthleteSelector";
import { buildClubScopedHref, DashboardShell } from "@/components/analytics/DashboardShell";
import { ExportAnalyticsButton } from "@/components/analytics/ExportAnalyticsButton";
import {
  formatAnalyticsPeriodLabel,
  hasEvolutionActivity,
} from "@/components/analytics/format";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type {
  DashboardAthleteOption,
  DashboardClubOption,
} from "@/lib/analytics/dashboard-queries";
import {
  type AnalyticsFilters,
  buildDashboardHref,
  getDefaultAnalyticsFilters,
  hasActiveAnalyticsFilters,
} from "@/lib/analytics/filters";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export type ManagerDashboardViewProps = {
  clubs: DashboardClubOption[];
  activeClub: DashboardClubOption;
  athletes: readonly DashboardAthleteOption[];
  selectedAthlete: DashboardAthleteOption | null;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution | null;
  filters?: AnalyticsFilters;
  filterError?: string | null;
};

/**
 * Manager dashboard view with athlete selector, filters bar, consent-guarded RPE visibility,
 * volume alert banner, KPIs, interactive charts, and weekly breakdown table.
 */
export function ManagerDashboardView({
  clubs,
  activeClub,
  athletes,
  selectedAthlete,
  hasHealthConsent,
  evolution,
  filters = getDefaultAnalyticsFilters(),
  filterError = null,
}: ManagerDashboardViewProps) {
  const trainingHref = buildClubScopedHref("/training", activeClub.id);
  const clubHref = buildClubScopedHref("/club", activeClub.id);

  if (athletes.length === 0 || !selectedAthlete || !evolution) {
    return (
      <DashboardShell subtitle={activeClub.name} clubs={clubs} activeClub={activeClub}>
        <EmptyState
          icon="groups"
          title="Este club aún no tiene atletas"
          description="Invita a corredores o aprueba solicitudes pendientes en la gestión del club para consultar aquí su evolución semanal y sus alertas de volumen."
          action={<Button href={clubHref}>Ir al club</Button>}
        />
      </DashboardShell>
    );
  }

  const hasActivity = hasEvolutionActivity(evolution);
  const hasActiveFilters = hasActiveAnalyticsFilters(filters);
  const resetHref = buildDashboardHref({
    orgId: activeClub.id,
    athleteId: selectedAthlete.id,
    filters: getDefaultAnalyticsFilters(),
  });

  return (
    <DashboardShell
      subtitle={`${activeClub.name} · Panel de Manager · ${formatAnalyticsPeriodLabel(filters)}`}
      clubs={clubs}
      activeClub={activeClub}
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <ExportAnalyticsButton
            orgId={activeClub.id}
            athleteId={selectedAthlete.id}
            filters={filters}
          />
          <Button variant="ghost" href={trainingHref}>
            Entrenamiento
          </Button>
        </div>
      }
    >
      <Card
        as="section"
        aria-labelledby="manager-athlete-selector-heading"
        className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <h2 id="manager-athlete-selector-heading" className="sr-only">
          Selector de atleta
        </h2>
        <AthleteSelector
          orgId={activeClub.id}
          athletes={athletes}
          selectedAthleteId={selectedAthlete.id}
          filters={filters}
        />
        <div className="flex flex-wrap items-center gap-2 md:pb-3">
          <Badge variant={hasHealthConsent ? "success" : "neutral"}>
            {hasHealthConsent ? "Consentimiento de salud activo" : "Sin consentimiento de salud"}
          </Badge>
          <span className="font-heading text-body-sm tabular-nums text-text-secondary">
            {athletes.length === 1
              ? "1 atleta en el club"
              : `${athletes.length} atletas en el club`}
          </span>
        </div>
      </Card>

      <AnalyticsFiltersBar
        orgId={activeClub.id}
        athleteId={selectedAthlete.id}
        filters={filters}
      />

      {filterError && (
        <Alert variant="error">
          <p>{filterError}</p>
        </Alert>
      )}

      {!hasHealthConsent && (
        <Alert variant="info">
          <p>
            El RPE de{" "}
            <strong className="font-semibold text-text-primary">
              {selectedAthlete.label}
            </strong>{" "}
            no está disponible porque no ha activado el consentimiento de salud. Puedes seguir
            consultando su volumen semanal y sus sesiones completadas.
          </p>
        </Alert>
      )}

      {!hasActivity ? (
        <EmptyState
          icon="run"
          live={hasActiveFilters}
          title={
            hasActiveFilters
              ? `${selectedAthlete.label} no tiene sesiones completadas con los filtros actuales`
              : `${selectedAthlete.label} no tiene sesiones completadas en las últimas 6 semanas`
          }
          description={
            hasActiveFilters
              ? "Prueba a cambiar el rango de fechas o el tipo de sesión, o restablece los filtros para volver a las últimas 6 semanas."
              : "Cuando complete o registre una sesión en Entrenamiento verás aquí su volumen semanal, sus sesiones y su evolución a 6 semanas."
          }
          action={
            hasActiveFilters ? (
              <Button href={resetHref}>Restablecer filtros</Button>
            ) : (
              <Button variant="ghost" href={trainingHref}>
                Ir a Entrenamiento
              </Button>
            )
          }
        />
      ) : (
        <AnalyticsDashboardBody
          evolution={evolution}
          hasHealthConsent={hasHealthConsent}
          orgId={activeClub.id}
          athleteId={selectedAthlete.id}
          filters={filters}
          viewerRole="manager"
          athleteLabel={selectedAthlete.label}
        />
      )}
    </DashboardShell>
  );
}
