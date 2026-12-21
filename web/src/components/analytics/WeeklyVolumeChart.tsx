"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  formatAverageRpe,
  formatPaceOrDash,
  formatVolumeChartHeading,
  formatVolumeKm,
  formatWeekRangeLabel,
  formatWeekShortLabel,
} from "@/components/analytics/format";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import type { AnalyticsFilters } from "@/lib/analytics/filters";
import type { WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

export type WeeklyVolumeChartProps = {
  weeks: readonly WeeklyEvolutionPoint[];
  volumeAlertTriggered: boolean;
  hasHealthConsent?: boolean;
  filters?: AnalyticsFilters;
};

export type WeeklyVolumeChartDatum = {
  weekStart: string;
  label: string;
  rangeLabel: string;
  volumeKm: number;
  volumeMeters: number;
  completedSessionsCount: number;
  averagePaceSecondsPerKm: number | null;
  averageRpe?: number | null;
  isCurrentWeek: boolean;
  fill: string;
};

type WeeklyVolumeTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: WeeklyVolumeChartDatum }>;
  hasHealthConsent: boolean;
};

export function WeeklyVolumeTooltip({
  active,
  payload,
  hasHealthConsent,
}: WeeklyVolumeTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) {
    return null;
  }

  const sessionsText =
    datum.completedSessionsCount === 1
      ? "1 sesión completada"
      : `${datum.completedSessionsCount.toLocaleString("es-ES")} sesiones completadas`;

  return (
    <div className="rounded border border-border-strong bg-surface-overlay p-3 text-body-sm text-text-primary">
      <p className="font-heading font-semibold text-text-primary">
        {datum.rangeLabel}
      </p>
      <dl className="mt-1.5 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-text-secondary">Volumen</dt>
          <dd className="font-heading font-semibold tabular-nums">
            {formatVolumeKm(datum.volumeMeters)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-text-secondary">Sesiones</dt>
          <dd className="font-heading tabular-nums">{sessionsText}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-text-secondary">Ritmo medio</dt>
          <dd className="font-heading tabular-nums">
            {formatPaceOrDash(datum.averagePaceSecondsPerKm)}
          </dd>
        </div>
        {hasHealthConsent &&
          datum.averageRpe !== undefined &&
          datum.averageRpe !== null && (
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-secondary">RPE medio</dt>
              <dd className="font-heading tabular-nums">
                {formatAverageRpe(datum.averageRpe)} / 10
              </dd>
            </div>
          )}
      </dl>
    </div>
  );
}

/**
 * Interactive Recharts v3 bar chart showing completed weekly running volume.
 */
export function WeeklyVolumeChart({
  weeks,
  volumeAlertTriggered,
  hasHealthConsent = false,
  filters,
}: WeeklyVolumeChartProps) {
  const lastWeekStart = weeks[weeks.length - 1]?.weekStart;
  const hasCurrentWeekHighlight = weeks.some(
    (w) => w.isCurrentWeek && !(w.weekStart === lastWeekStart && volumeAlertTriggered),
  );

  const chartData: WeeklyVolumeChartDatum[] = weeks.map((w) => {
    const isAlertBar = w.weekStart === lastWeekStart && volumeAlertTriggered;
    const fill = isAlertBar
      ? "var(--color-volume-alert)"
      : w.isCurrentWeek
        ? "var(--color-volt)"
        : "var(--color-session-rodaje)";

    const base: WeeklyVolumeChartDatum = {
      weekStart: w.weekStart,
      label: formatWeekShortLabel(w.weekStart),
      rangeLabel: formatWeekRangeLabel(w.weekStart),
      volumeKm: Number((w.volumeMeters / 1000).toFixed(1)),
      volumeMeters: w.volumeMeters,
      completedSessionsCount: w.completedSessionsCount,
      averagePaceSecondsPerKm: w.averagePaceSecondsPerKm,
      isCurrentWeek: w.isCurrentWeek,
      fill,
    };

    if (hasHealthConsent) {
      return { ...base, averageRpe: w.averageRpe };
    }
    return base;
  });

  const heading = formatVolumeChartHeading(weeks.length, filters);

  return (
    <Card
      as="section"
      aria-labelledby="weekly-volume-chart-heading"
      className="flex h-full w-full flex-col gap-4 border-session-rodaje/25"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md border border-session-rodaje/30 bg-session-rodaje/12 text-session-rodaje"
          >
            <Icon name="run" size={16} />
          </span>
          <h2
            id="weekly-volume-chart-heading"
            className="font-heading text-headline-sm text-text-primary"
          >
            {heading}
          </h2>
        </div>
        <ul className="flex flex-wrap items-center gap-3 text-body-sm text-text-secondary">
          <li className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-session-rodaje" />
            <span>Semanas anteriores</span>
          </li>
          {hasCurrentWeekHighlight && (
            <li className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-volt" />
              <span>Semana actual</span>
            </li>
          )}
          {volumeAlertTriggered && (
            <li className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-volume-alert" />
              <span>Volume Alert (&gt;10%)</span>
            </li>
          )}
        </ul>
      </div>

      <figure className="my-auto flex flex-col gap-2">
        <figcaption className="sr-only">
          {`Evolución del volumen semanal de ${weeks.length} semanas: ${weeks
            .map((w) => {
              const parts = [
                `${formatWeekRangeLabel(w.weekStart)}: ${formatVolumeKm(w.volumeMeters)}`,
                `${w.completedSessionsCount} sesiones`,
                `ritmo ${formatPaceOrDash(w.averagePaceSecondsPerKm)}`,
              ];
              if (hasHealthConsent && w.averageRpe !== null) {
                parts.push(`RPE ${formatAverageRpe(w.averageRpe)}`);
              }
              return parts.join(", ");
            })
            .join("; ")}.`}
        </figcaption>

        <div className="w-full overflow-x-auto">
          <div
            className="h-80 w-full"
            style={weeks.length > 8 ? { minWidth: `${weeks.length * 4}rem` } : undefined}
          >
            <ResponsiveContainer
              width="100%"
              height={320}
              initialDimension={{ width: 640, height: 320 }}
            >
              <BarChart
                data={chartData}
                accessibilityLayer
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid
                  stroke="var(--color-border-subtle)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  stroke="var(--color-text-muted)"
                  tick={{ fill: "var(--color-text-secondary)", fontSize: 12 }}
                  tickLine={false}
                />
                <YAxis
                  stroke="var(--color-text-muted)"
                  tick={{ fill: "var(--color-text-secondary)", fontSize: 12 }}
                  tickLine={false}
                  unit=" km"
                  width={56}
                />
                <Tooltip
                  cursor={{ fill: "var(--color-surface-overlay)", opacity: 0.45 }}
                  content={(tooltipProps) => (
                    <WeeklyVolumeTooltip
                      active={tooltipProps.active}
                      payload={
                        tooltipProps.payload as
                          | ReadonlyArray<{ payload?: WeeklyVolumeChartDatum }>
                          | undefined
                      }
                      hasHealthConsent={hasHealthConsent}
                    />
                  )}
                />
                <Bar
                  dataKey="volumeKm"
                  name="Volumen (km)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={56}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </figure>
    </Card>
  );
}
