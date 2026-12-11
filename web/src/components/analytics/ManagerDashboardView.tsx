import { AnalyticsKpiGrid } from "@/components/analytics/AnalyticsKpiGrid";
import { AthleteSelector } from "@/components/analytics/AthleteSelector";
import { buildClubScopedHref, DashboardShell } from "@/components/analytics/DashboardShell";
import { hasEvolutionActivity } from "@/components/analytics/format";
import { VolumeAlertBanner } from "@/components/analytics/VolumeAlertBanner";
import { WeeklyEvolutionTable } from "@/components/analytics/WeeklyEvolutionTable";
import { WeeklyVolumeChart } from "@/components/analytics/WeeklyVolumeChart";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type {
  DashboardAthleteOption,
  DashboardClubOption,
} from "@/lib/analytics/dashboard-queries";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";

export type ManagerDashboardViewProps = {
  clubs: DashboardClubOption[];
  activeClub: DashboardClubOption;
  athletes: readonly DashboardAthleteOption[];
  selectedAthlete: DashboardAthleteOption | null;
  hasHealthConsent: boolean;
  evolution: WeeklyEvolution | null;
};

/**
 * Manager dashboard view with athlete selector, consent-guarded RPE visibility,
 * volume alert banner, KPIs, 6-week volume chart, and weekly breakdown table.
 */
export function ManagerDashboardView({
  clubs,
  activeClub,
  athletes,
  selectedAthlete,
  hasHealthConsent,
  evolution,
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

  return (
    <DashboardShell
      subtitle={`${activeClub.name} · Panel de Manager · Últimas 6 semanas`}
      clubs={clubs}
      activeClub={activeClub}
      actions={
        <Button variant="ghost" href={trainingHref}>
          Entrenamiento
        </Button>
      }
    >
      <Card
        as="section"
        aria-label="Selector de atleta"
        className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
      >
        <AthleteSelector
          orgId={activeClub.id}
          athletes={athletes}
          selectedAthleteId={selectedAthlete.id}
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
          title={`${selectedAthlete.label} aún no tiene sesiones registradas`}
          description="Cuando registre su primera sesión completada en las últimas 6 semanas verás aquí su volumen semanal, sus sesiones y su evolución."
          action={
            <Button variant="ghost" href={trainingHref}>
              Ir a Entrenamiento
            </Button>
          }
        />
      ) : (
        <>
          <VolumeAlertBanner
            volumeTrend={evolution.volumeTrend}
            viewerRole="manager"
            athleteLabel={selectedAthlete.label}
          />
          <AnalyticsKpiGrid
            evolution={evolution}
            hasHealthConsent={hasHealthConsent}
            viewerRole="manager"
          />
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
