import Link from "next/link";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { RpeBadge } from "@/components/ui/RpeBadge";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import { cn } from "@/lib/cn";
import { RPE_DESCRIPTORS, type RpeValue } from "@/lib/training/rpe";
import {
  type AnalyticsViewerRole,
  formatAverageRpe,
  formatDeltaPercent,
  formatVolumeKm,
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

function getVariationStyle(volumeTrend: VolumeTrend): {
  variant: BadgeVariant;
  label: string;
  cardBorder: string;
  chipClass: string;
  valueClass: string;
  icon: "warning" | "bolt";
} {
  if (volumeTrend.volumeAlertTriggered) {
    return {
      variant: "warning",
      label: "Subida >10%",
      cardBorder: "border-volume-alert/50",
      chipClass: "border-volume-alert/30 bg-volume-alert/12 text-volume-alert",
      valueClass: "text-volume-alert",
      icon: "warning",
    };
  }
  if (volumeTrend.deltaPercent === null) {
    return {
      variant: "neutral",
      label: "Sin referencia",
      cardBorder: "border-border-subtle",
      chipClass: "border-border-strong bg-surface-overlay text-text-secondary",
      valueClass: "text-text-primary",
      icon: "bolt",
    };
  }
  if (volumeTrend.deltaPercent > 0) {
    return {
      variant: "success",
      label: "En progreso",
      cardBorder: "border-rpe-low/30",
      chipClass: "border-rpe-low/30 bg-rpe-low/12 text-rpe-low",
      valueClass: "text-rpe-low",
      icon: "bolt",
    };
  }
  if (volumeTrend.deltaPercent < 0) {
    return {
      variant: "neutral",
      label: "En descenso",
      cardBorder: "border-border-subtle",
      chipClass: "border-border-strong bg-surface-overlay text-text-secondary",
      valueClass: "text-text-primary",
      icon: "bolt",
    };
  }
  return {
    variant: "neutral",
    label: "Estable",
    cardBorder: "border-border-subtle",
    chipClass: "border-border-strong bg-surface-overlay text-text-secondary",
    valueClass: "text-text-primary",
    icon: "bolt",
  };
}

function getRpeToneClasses(value: RpeValue): {
  cardBorder: string;
  chipClass: string;
  valueClass: string;
} {
  if (value <= 3) {
    return {
      cardBorder: "border-rpe-low/30",
      chipClass: "border-rpe-low/30 bg-rpe-low/12 text-rpe-low",
      valueClass: "text-rpe-low",
    };
  }
  if (value <= 6) {
    return {
      cardBorder: "border-rpe-moderate/30",
      chipClass: "border-rpe-moderate/30 bg-rpe-moderate/12 text-rpe-moderate",
      valueClass: "text-rpe-moderate",
    };
  }
  if (value <= 8) {
    return {
      cardBorder: "border-rpe-hard/30",
      chipClass: "border-rpe-hard/30 bg-rpe-hard/12 text-rpe-hard",
      valueClass: "text-rpe-hard",
    };
  }
  return {
    cardBorder: "border-rpe-max/30",
    chipClass: "border-rpe-max/30 bg-rpe-max/12 text-rpe-max",
    valueClass: "text-rpe-max",
  };
}

/**
 * Renders the 4 KPI cards (volume, delta, sessions, average RPE)
 * with consistent headline-lg numeric hierarchy and semantic Kinetic Obsidian tokens,
 * omitting all RPE values when health consent is absent.
 */
export function AnalyticsKpiGrid({
  evolution,
  hasHealthConsent,
  viewerRole = "athlete",
}: AnalyticsKpiGridProps) {
  const { currentWeek, volumeTrend, weeks, summary } = evolution;
  const isCurrentWeek = currentWeek.isCurrentWeek;
  const isSingleWeek = weeks.length === 1;
  const variation = getVariationStyle(volumeTrend);
  const noConsentCopy = NO_CONSENT_COPY[viewerRole];
  const rpeBadgeValue =
    hasHealthConsent && currentWeek.averageRpe !== null
      ? toRpeBadgeValue(currentWeek.averageRpe)
      : null;
  const rpeTone = rpeBadgeValue !== null ? getRpeToneClasses(rpeBadgeValue) : null;

  return (
    <section aria-labelledby="dashboard-kpis-heading">
      <h2 id="dashboard-kpis-heading" className="sr-only">
        {isCurrentWeek
          ? "Indicadores de la semana actual"
          : "Indicadores del periodo seleccionado"}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="flex flex-col gap-3 border-session-rodaje/30">
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading text-label-caps uppercase text-text-secondary">
              {isCurrentWeek ? "Volumen semanal" : "Volumen última semana"}
            </span>
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-session-rodaje/30 bg-session-rodaje/12 text-session-rodaje"
            >
              <Icon name="run" size={16} />
            </span>
          </div>
          <p className="font-heading text-headline-lg font-bold tabular-nums text-text-primary">
            {formatVolumeKm(currentWeek.volumeMeters)}
          </p>
          <div className="mt-auto flex flex-col gap-0.5 text-body-sm tabular-nums text-text-secondary">
            {!isSingleWeek && (
              <p>Semana anterior: {formatVolumeKm(volumeTrend.previousWeekMeters)}</p>
            )}
            <p>Total periodo: {formatVolumeKm(summary.totalVolumeMeters)}</p>
          </div>
        </Card>

        <Card className={cn("flex flex-col gap-3", variation.cardBorder)}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading text-label-caps uppercase text-text-secondary">
              Variación semanal
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-md border",
                variation.chipClass,
              )}
            >
              <Icon name={variation.icon} size={16} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn("font-heading text-headline-lg font-bold tabular-nums", variation.valueClass)}>
              {formatDeltaPercent(volumeTrend.deltaPercent, volumeTrend.volumeAlertTriggered)}
            </p>
            <Badge variant={variation.variant}>{variation.label}</Badge>
          </div>
          <p className="mt-auto text-body-sm text-text-secondary">
            {isSingleWeek
              ? "Rango de 1 semana"
              : volumeTrend.deltaPercent === null
                ? "Sin datos en la semana anterior"
                : "Respecto a la semana anterior"}
          </p>
        </Card>

        <Card className="flex flex-col gap-3 border-rpe-low/30">
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading text-label-caps uppercase text-text-secondary">
              Sesiones completadas
            </span>
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-rpe-low/30 bg-rpe-low/12 text-rpe-low"
            >
              <Icon name="check" size={16} />
            </span>
          </div>
          <p className="font-heading text-headline-lg font-bold tabular-nums text-text-primary">
            {currentWeek.completedSessionsCount.toLocaleString("es-ES")}
          </p>
          <div className="mt-auto flex flex-col gap-0.5 text-body-sm tabular-nums text-text-secondary">
            <p>{isCurrentWeek ? "Esta semana" : "En la última semana"}</p>
            <p>
              Total {weeks.length} sem.:{" "}
              {summary.totalCompletedSessions.toLocaleString("es-ES")}{" "}
              {summary.totalCompletedSessions === 1 ? "sesión" : "sesiones"}
            </p>
          </div>
        </Card>

        <Card
          className={cn(
            "flex flex-col gap-3",
            rpeTone ? rpeTone.cardBorder : "border-border-subtle",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading text-label-caps uppercase text-text-secondary">
              RPE medio
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-md border",
                rpeTone
                  ? rpeTone.chipClass
                  : "border-border-strong bg-surface-overlay text-text-secondary",
              )}
            >
              <Icon name={hasHealthConsent ? "bolt" : "lock"} size={16} />
            </span>
          </div>
          {hasHealthConsent ? (
            currentWeek.averageRpe !== null && rpeBadgeValue !== null && rpeTone ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <p className={cn("font-heading text-headline-lg font-bold tabular-nums", rpeTone.valueClass)}>
                    {formatAverageRpe(currentWeek.averageRpe)} / 10
                  </p>
                  <RpeBadge value={rpeBadgeValue} shape="pill" />
                </div>
                <p className="mt-auto text-body-sm text-text-secondary">
                  {RPE_DESCRIPTORS[rpeBadgeValue].label}
                </p>
              </>
            ) : (
              <>
                <p className="font-heading text-headline-lg font-bold tabular-nums text-text-muted">
                  —
                </p>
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
