import Link from "next/link";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { RpeBadge } from "@/components/ui/RpeBadge";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { RPE_DESCRIPTORS } from "@/lib/training/rpe";
import {
  type AnalyticsViewerRole,
  formatAverageRpe,
  formatDeltaPercent,
  formatVolumeKm,
  formatWeeklyFrequency,
  toRpeBadgeValue,
} from "./format";

export interface AnalyticsKpiGridProps {
  evolution: WeeklyEvolution;
  hasHealthConsent: boolean;
  viewerRole?: AnalyticsViewerRole;
}

const NO_CONSENT_COPY: Record<
  AnalyticsViewerRole,
  { message: string; showSettingsLink: boolean }
> = {
  athlete: {
    message: "Activa el consentimiento de salud para ver tu RPE medio.",
    showSettingsLink: true,
  },
  manager: {
    message: "Este atleta no ha activado el consentimiento de salud para mostrar su RPE.",
    showSettingsLink: false,
  },
};

function getVariationBadge(volumeTrend: VolumeTrend): {
  variant: BadgeVariant;
  label: string;
} {
  if (volumeTrend.volumeAlertTriggered) {
    return { variant: "warning", label: "Subida >10%" };
  }
  if (volumeTrend.deltaPercent === null) {
    return { variant: "neutral", label: "Sin referencia" };
  }
  if (volumeTrend.deltaPercent > 0) {
    return { variant: "success", label: "En progreso" };
  }
  if (volumeTrend.deltaPercent < 0) {
    return { variant: "neutral", label: "En descenso" };
  }
  return { variant: "neutral", label: "Estable" };
}

/**
 * Renders the 4 KPI cards (volume, delta, sessions, average RPE)
 * while omitting all RPE values when health consent is absent.
 */
export function AnalyticsKpiGrid({
  evolution,
  hasHealthConsent,
  viewerRole = "athlete",
}: AnalyticsKpiGridProps) {
  const { currentWeek, volumeTrend, weeks, summary } = evolution;
  const isCurrentWeek = currentWeek.isCurrentWeek;
  const isSingleWeek = weeks.length === 1;
  const variationBadge = getVariationBadge(volumeTrend);
  const noConsentCopy = NO_CONSENT_COPY[viewerRole];
  const rpeBadgeValue =
    hasHealthConsent && currentWeek.averageRpe !== null
      ? toRpeBadgeValue(currentWeek.averageRpe)
      : null;

  return (
    <section aria-labelledby="dashboard-kpis-heading">
      <h2 id="dashboard-kpis-heading" className="sr-only">
        {isCurrentWeek
          ? "Indicadores de la semana actual"
          : "Indicadores del periodo seleccionado"}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="flex flex-col gap-2">
          <span className="font-heading text-label-caps uppercase text-text-secondary">
            {isCurrentWeek ? "Volumen semanal" : "Volumen última semana"}
          </span>
          <p className="font-heading text-metric-huge tabular-nums text-text-primary">
            {formatVolumeKm(currentWeek.volumeMeters)}
          </p>
          <div className="mt-auto flex flex-col gap-0.5 text-body-sm tabular-nums text-text-secondary">
            {!isSingleWeek && (
              <p>Semana anterior: {formatVolumeKm(volumeTrend.previousWeekMeters)}</p>
            )}
            {(isSingleWeek || !isCurrentWeek) && (
              <p>Total periodo: {formatVolumeKm(summary.totalVolumeMeters)}</p>
            )}
          </div>
        </Card>

        <Card className="flex flex-col gap-2">
          <span className="font-heading text-label-caps uppercase text-text-secondary">
            Variación semanal
          </span>
          <p className="font-heading text-metric-huge tabular-nums text-text-primary">
            {formatDeltaPercent(volumeTrend.deltaPercent, volumeTrend.volumeAlertTriggered)}
          </p>
          <Badge variant={variationBadge.variant} className="self-start">
            {variationBadge.label}
          </Badge>
          <p className="mt-auto text-body-sm text-text-secondary">
            {isSingleWeek
              ? "Rango de 1 semana"
              : volumeTrend.deltaPercent === null
                ? "Sin datos en la semana anterior"
                : "Respecto a la semana anterior"}
          </p>
        </Card>

        <Card className="flex flex-col gap-2">
          <span className="font-heading text-label-caps uppercase text-text-secondary">
            Sesiones completadas
          </span>
          <p className="font-heading text-metric-huge tabular-nums text-text-primary">
            {currentWeek.completedSessionsCount.toLocaleString("es-ES")}
          </p>
          <div className="mt-auto flex flex-col gap-0.5 text-body-sm tabular-nums text-text-secondary">
            <p>
              Media {weeks.length} sem.: {formatWeeklyFrequency(evolution.weeklyFrequency)} ses./sem.
            </p>
            <p>
              Total periodo: {summary.totalCompletedSessions.toLocaleString("es-ES")}
            </p>
          </div>
        </Card>

        <Card className="flex flex-col gap-2">
          <span className="font-heading text-label-caps uppercase text-text-secondary">
            RPE medio
          </span>
          {hasHealthConsent ? (
            currentWeek.averageRpe !== null && rpeBadgeValue !== null ? (
              <>
                <div className="flex items-center gap-2">
                  <RpeBadge value={rpeBadgeValue} shape="pill" />
                  <span className="font-heading text-headline-md tabular-nums text-text-primary">
                    {formatAverageRpe(currentWeek.averageRpe)} / 10
                  </span>
                </div>
                <p className="mt-auto text-body-sm text-text-secondary">
                  {RPE_DESCRIPTORS[rpeBadgeValue].label}
                </p>
              </>
            ) : (
              <>
                <p className="font-heading text-metric-huge tabular-nums text-text-muted">—</p>
                <p className="mt-auto text-body-sm text-text-secondary">
                  {isCurrentWeek
                    ? "Sin RPE registrado esta semana"
                    : "Sin RPE registrado esa semana"}
                </p>
              </>
            )
          ) : (
            <>
              <Badge variant="neutral" className="self-start">
                No disponible
              </Badge>
              <p
                className={
                  noConsentCopy.showSettingsLink
                    ? "text-body-sm text-text-secondary"
                    : "mt-auto text-body-sm text-text-secondary"
                }
              >
                {noConsentCopy.message}
              </p>
              {noConsentCopy.showSettingsLink && (
                <Link
                  href="/settings?tab=privacidad"
                  className="mt-auto text-body-sm font-medium text-volt underline underline-offset-4 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt"
                >
                  Gestionar en Ajustes
                </Link>
              )}
            </>
          )}
        </Card>
      </div>
    </section>
  );
}
