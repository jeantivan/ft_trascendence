"use client";

import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AnalyticsChartTooltip,
  type AnalyticsTooltipRow,
} from "@/components/analytics/AnalyticsChartTooltip";
import {
  type AnalyticsViewerRole,
  formatAverageRpe,
  formatPaceAxisTick,
  formatPaceOrDash,
  formatWeekRangeLabel,
  formatWeekShortLabel,
} from "@/components/analytics/format";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import type { WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";

export type WeeklyPaceRpeChartProps = {
  weeks: readonly WeeklyEvolutionPoint[];
  hasHealthConsent: boolean;
  viewerRole?: AnalyticsViewerRole;
};

type MetricMode = "both" | "pace" | "rpe";

const METRIC_MODES: readonly MetricMode[] = ["both", "pace", "rpe"];

function isMetricMode(value: string): value is MetricMode {
  return value === "both" || value === "pace" || value === "rpe";
}

export type WeeklyPaceRpeDatum = {
  weekStart: string;
  label: string;
  rangeLabel: string;
  averagePaceSecondsPerKm: number | null;
  averageRpe?: number | null;
};

type WeeklyPaceRpeTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: WeeklyPaceRpeDatum }>;
  hasHealthConsent: boolean;
  showPace: boolean;
  showRpe: boolean;
};

export function WeeklyPaceRpeTooltip({
  active,
  payload,
  hasHealthConsent,
  showPace,
  showRpe,
}: WeeklyPaceRpeTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) {
    return null;
  }

  const rows: AnalyticsTooltipRow[] = [];

  if (showPace) {
    rows.push({
      label: "Ritmo medio",
      value: formatPaceOrDash(datum.averagePaceSecondsPerKm),
    });
  }

  if (hasHealthConsent && showRpe) {
    rows.push({
      label: "RPE medio",
      value:
        datum.averageRpe !== undefined && datum.averageRpe !== null
          ? `${formatAverageRpe(datum.averageRpe)} / 10`
          : "—",
    });
  }

  return <AnalyticsChartTooltip title={datum.rangeLabel} rows={rows} />;
}

/**
 * Interactive Recharts v3 line chart for weekly average pace (min/km) and
 * consent-gated average RPE (1-10).
 */
export function WeeklyPaceRpeChart({
  weeks,
  hasHealthConsent,
  viewerRole = "athlete",
}: WeeklyPaceRpeChartProps) {
  const [metricMode, setMetricMode] = useState<MetricMode>("both");

  const effectiveMode: MetricMode = hasHealthConsent ? metricMode : "pace";
  const showPace = effectiveMode === "both" || effectiveMode === "pace";
  const showRpe = hasHealthConsent && (effectiveMode === "both" || effectiveMode === "rpe");

  const chartData: WeeklyPaceRpeDatum[] = weeks.map((w) => {
    const base: WeeklyPaceRpeDatum = {
      weekStart: w.weekStart,
      label: formatWeekShortLabel(w.weekStart),
      rangeLabel: formatWeekRangeLabel(w.weekStart),
      averagePaceSecondsPerKm: w.averagePaceSecondsPerKm,
    };

    if (hasHealthConsent) {
      return { ...base, averageRpe: w.averageRpe };
    }
    return base;
  });

  const hasAnyPace = weeks.some((w) => w.averagePaceSecondsPerKm !== null);
  const hasAnyRpe = hasHealthConsent && weeks.some((w) => w.averageRpe !== null);
  const hasVisibleSeriesData =
    (showPace && hasAnyPace) || (showRpe && hasAnyRpe);

  const emptyMessage =
    showRpe && !showPace
      ? "Registra RPE en tus sesiones completadas para ver la evolución de esfuerzo percibido."
      : "Registra distancia y duración en tus sesiones completadas para ver la evolución de ritmo.";

  const heading = hasHealthConsent
    ? "Ritmo medio y RPE semanal"
    : "Ritmo medio semanal";

  const consentNotice =
    viewerRole === "manager"
      ? "La serie de RPE está oculta porque este atleta no ha activado el consentimiento de salud."
      : "Activa el consentimiento de salud en Ajustes para ver la serie de RPE.";

  const headerTitle = (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-md border border-volt/30 bg-volt/12 text-volt"
      >
        <Icon name="clock" size={16} />
      </span>
      <h2
        id="weekly-pace-rpe-chart-heading"
        className="font-heading text-headline-sm text-text-primary"
      >
        {heading}
      </h2>
    </div>
  );

  const chartBody = (
    <>
      <ul className="flex flex-wrap items-center gap-4 text-body-sm text-text-secondary">
        {showPace && (
          <li className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-2 rounded-full bg-session-rodaje" />
            <span>Ritmo medio (min/km)</span>
          </li>
        )}
        {showRpe && (
          <li className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-2 rounded-full bg-volt" />
            <span>RPE medio (1–10)</span>
          </li>
        )}
      </ul>

      {!hasHealthConsent && (
        <p className="text-body-sm text-text-secondary">{consentNotice}</p>
      )}

      <figure className="flex flex-col gap-2">
        <figcaption className="sr-only">
          {`Evolución semanal de ritmo${hasHealthConsent ? " y RPE" : ""}: ${weeks
            .map((w) => {
              const parts = [
                `${formatWeekRangeLabel(w.weekStart)}: ritmo ${formatPaceOrDash(w.averagePaceSecondsPerKm)}`,
              ];
              if (hasHealthConsent) {
                parts.push(
                  `RPE ${w.averageRpe !== null ? formatAverageRpe(w.averageRpe) : "sin dato"}`,
                );
              }
              return parts.join(", ");
            })
            .join("; ")}.`}
        </figcaption>

        {!hasVisibleSeriesData ? (
          <div className="flex h-72 items-center justify-center rounded border border-border-subtle bg-surface-overlay/40 p-6 text-center">
            <p className="max-w-sm text-body-sm text-text-secondary">
              {emptyMessage}
            </p>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer
              width="100%"
              height={288}
              initialDimension={{ width: 960, height: 288 }}
            >
              <LineChart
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
                {showPace && (
                  <YAxis
                    yAxisId="pace"
                    stroke="var(--color-text-muted)"
                    tick={{ fill: "var(--color-text-secondary)", fontSize: 12 }}
                    tickLine={false}
                    tickFormatter={formatPaceAxisTick}
                    domain={["auto", "auto"]}
                    width={76}
                  />
                )}
                {showRpe && (
                  <YAxis
                    yAxisId="rpe"
                    orientation="right"
                    domain={[1, 10]}
                    ticks={[1, 3, 5, 7, 10]}
                    stroke="var(--color-text-muted)"
                    tick={{ fill: "var(--color-text-secondary)", fontSize: 12 }}
                    tickLine={false}
                    width={36}
                  />
                )}
                <Tooltip
                  cursor={{ stroke: "var(--color-border-strong)" }}
                  content={(tooltipProps) => (
                    <WeeklyPaceRpeTooltip
                      active={tooltipProps.active}
                      payload={
                        tooltipProps.payload as
                          | ReadonlyArray<{ payload?: WeeklyPaceRpeDatum }>
                          | undefined
                      }
                      hasHealthConsent={hasHealthConsent}
                      showPace={showPace}
                      showRpe={showRpe}
                    />
                  )}
                />
                {showPace && (
                  <Line
                    yAxisId="pace"
                    type="monotone"
                    dataKey="averagePaceSecondsPerKm"
                    name="Ritmo medio"
                    stroke="var(--color-session-rodaje)"
                    strokeWidth={2.5}
                    dot={{
                      r: 4,
                      fill: "var(--color-session-rodaje)",
                      stroke: "var(--color-surface-elevated)",
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 6 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                {showRpe && (
                  <Line
                    yAxisId="rpe"
                    type="monotone"
                    dataKey="averageRpe"
                    name="RPE medio"
                    stroke="var(--color-volt)"
                    strokeWidth={2.5}
                    dot={{
                      r: 4,
                      fill: "var(--color-volt)",
                      stroke: "var(--color-surface-elevated)",
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 6 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </figure>
    </>
  );

  return (
    <Card
      as="section"
      aria-labelledby="weekly-pace-rpe-chart-heading"
      className="flex flex-col gap-4 border-volt/25"
    >
      {hasHealthConsent ? (
        <Tabs
          value={metricMode}
          onValueChange={(nextValue) => {
            if (isMetricMode(nextValue)) {
              setMetricMode(nextValue);
            }
          }}
          variant="segmented"
          className="gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            {headerTitle}
            <TabsList aria-label="Series visibles de ritmo y RPE">
              <TabsTrigger value="both">Ambos</TabsTrigger>
              <TabsTrigger value="pace">Ritmo</TabsTrigger>
              <TabsTrigger value="rpe">RPE</TabsTrigger>
            </TabsList>
          </div>
          {METRIC_MODES.map((mode) => (
            <TabsContent
              key={mode}
              value={mode}
              keepMounted
              className="flex flex-col gap-4"
            >
              {metricMode === mode ? chartBody : null}
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {headerTitle}
          </div>
          {chartBody}
        </>
      )}
    </Card>
  );
}
