"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { SessionType } from "@/generated/prisma/enums";
import { formatVolumeKm } from "@/components/analytics/format";
import { SESSION_TYPE_LABELS } from "@/components/training/format";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { type AnalyticsFilters, buildDashboardHref } from "@/lib/analytics/filters";
import type { SessionTypeDistributionItem } from "@/lib/analytics/weekly-evolution";
import { cn } from "@/lib/cn";

export type SessionTypeDistributionChartProps = {
  bySessionType: readonly SessionTypeDistributionItem[];
  orgId: string;
  athleteId?: string;
  filters: AnalyticsFilters;
};

const SESSION_TYPE_CHART_COLORS: Record<SessionType, string> = {
  rodaje: "var(--color-session-rodaje)",
  intervalos: "var(--color-session-intervalos)",
  cuestas: "var(--color-session-cuestas)",
  tirada_larga: "var(--color-session-tirada-larga)",
  fartlek: "var(--color-session-fartlek)",
};

const SESSION_TYPE_DOT_CLASSES: Record<SessionType, string> = {
  rodaje: "bg-session-rodaje",
  intervalos: "bg-session-intervalos",
  cuestas: "bg-session-cuestas",
  tirada_larga: "bg-session-tirada-larga",
  fartlek: "bg-session-fartlek",
};

function formatSharePercent(sharePercent: number): string {
  return `${sharePercent.toLocaleString("es-ES", { maximumFractionDigits: 1 })}%`;
}

export type SessionTypePieDatum = {
  sessionType: SessionType;
  label: string;
  volumeKm: number;
  volumeMeters: number;
  completedSessionsCount: number;
  sharePercent: number;
  fill: string;
};

type SessionTypeTooltipProps = {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: SessionTypePieDatum }>;
};

export function SessionTypeTooltip({ active, payload }: SessionTypeTooltipProps) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) {
    return null;
  }

  const sessionsText =
    datum.completedSessionsCount === 1
      ? "1 sesión"
      : `${datum.completedSessionsCount.toLocaleString("es-ES")} sesiones`;

  return (
    <div className="rounded border border-border-strong bg-surface-overlay p-3 text-body-sm text-text-primary">
      <p className="font-heading font-semibold text-text-primary">
        {datum.label}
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
          <dt className="text-text-secondary">Cuota</dt>
          <dd className="font-heading tabular-nums">
            {formatSharePercent(datum.sharePercent)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * Interactive Recharts v3 donut chart displaying volume share by SessionType
 * and toggling the SessionType filter in the URL on click or keyboard activation.
 */
export function SessionTypeDistributionChart({
  bySessionType,
  orgId,
  athleteId,
  filters,
}: SessionTypeDistributionChartProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [inspectedType, setInspectedType] = useState<SessionType | null>(null);

  const items: SessionTypePieDatum[] = bySessionType.map((item) => ({
    sessionType: item.sessionType,
    label: SESSION_TYPE_LABELS[item.sessionType],
    volumeKm: Number((item.volumeMeters / 1000).toFixed(1)),
    volumeMeters: item.volumeMeters,
    completedSessionsCount: item.completedSessionsCount,
    sharePercent: item.sharePercent,
    fill: SESSION_TYPE_CHART_COLORS[item.sessionType],
  }));

  const pieData = items.filter((item) => item.volumeMeters > 0);
  const totalVolumeMeters = items.reduce((sum, item) => sum + item.volumeMeters, 0);
  const hasCompletedSessions = items.some((item) => item.completedSessionsCount > 0);

  const activeDatum =
    items.find((item) => item.sessionType === inspectedType) ??
    items.find((item) => item.sessionType === filters.sessionType) ??
    null;

  function handleToggleSessionType(sessionType: SessionType) {
    const nextSessionType =
      filters.sessionType === sessionType ? undefined : sessionType;
    const nextFilters: AnalyticsFilters =
      filters.mode === "custom"
        ? {
            mode: "custom",
            from: filters.from,
            to: filters.to,
            ...(nextSessionType !== undefined ? { sessionType: nextSessionType } : {}),
          }
        : {
            mode: "preset",
            weeks: filters.weeks,
            ...(nextSessionType !== undefined ? { sessionType: nextSessionType } : {}),
          };

    startTransition(() => {
      router.push(
        buildDashboardHref({
          orgId,
          athleteId,
          filters: nextFilters,
        }),
      );
    });
  }

  return (
    <Card
      as="section"
      aria-labelledby="session-type-distribution-heading"
      aria-busy={isPending}
      className="flex h-full w-full flex-col gap-4 border-session-tirada-larga/25"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md border border-session-tirada-larga/30 bg-session-tirada-larga/12 text-session-tirada-larga"
          >
            <Icon name="dashboard" size={16} />
          </span>
          <h2
            id="session-type-distribution-heading"
            className="font-heading text-headline-sm text-text-primary"
          >
            Distribución por tipo de sesión
          </h2>
        </div>
        {filters.sessionType && (
          <span className="font-heading text-label-caps uppercase text-volt">
            Filtro: {SESSION_TYPE_LABELS[filters.sessionType]}
          </span>
        )}
      </div>

      <figure className="flex flex-col gap-4">
        <figcaption className="sr-only">
          {items.length === 0
            ? "Sin sesiones completadas para calcular la distribución por tipo de sesión."
            : `Distribución de volumen por tipo de sesión: ${items
                .map((item) => {
                  const sessionsText =
                    item.completedSessionsCount === 1
                      ? "1 sesión"
                      : `${item.completedSessionsCount} sesiones`;
                  return `${item.label}: ${formatVolumeKm(item.volumeMeters)}, ${sessionsText} (${formatSharePercent(item.sharePercent)})`;
                })
                .join("; ")}.`}
        </figcaption>

        {pieData.length === 0 ? (
          <div className="flex h-60 items-center justify-center rounded border border-border-subtle bg-surface-overlay/40 p-6 text-center">
            <p className="max-w-sm text-body-sm text-text-secondary">
              {hasCompletedSessions && totalVolumeMeters === 0
                ? "No hay distancia registrada para calcular la distribución por tipo."
                : "No hay sesiones completadas para mostrar la distribución por tipo."}
            </p>
          </div>
        ) : (
          <div className="relative h-60 w-full">
            <ResponsiveContainer
              width="100%"
              height={240}
              initialDimension={{ width: 320, height: 240 }}
            >
              <PieChart accessibilityLayer>
                <Pie
                  data={pieData}
                  dataKey="volumeKm"
                  nameKey="label"
                  innerRadius={62}
                  outerRadius={92}
                  paddingAngle={3}
                  stroke="var(--color-surface-elevated)"
                  strokeWidth={2}
                  isAnimationActive={false}
                  className="cursor-pointer"
                  onMouseEnter={(entry) => {
                    const payload = (entry as unknown as { payload?: SessionTypePieDatum })
                      ?.payload ?? (entry as unknown as SessionTypePieDatum);
                    if (payload?.sessionType) {
                      setInspectedType(payload.sessionType);
                    }
                  }}
                  onClick={(entry) => {
                    const payload = (entry as unknown as { payload?: SessionTypePieDatum })
                      ?.payload ?? (entry as unknown as SessionTypePieDatum);
                    if (payload?.sessionType) {
                      handleToggleSessionType(payload.sessionType);
                    }
                  }}
                />
                <Tooltip
                  content={(tooltipProps) => (
                    <SessionTypeTooltip
                      active={tooltipProps.active}
                      payload={
                        tooltipProps.payload as
                          | ReadonlyArray<{ payload?: SessionTypePieDatum }>
                          | undefined
                      }
                    />
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center"
            >
              <span className="max-w-28 truncate font-heading text-label-caps uppercase text-text-secondary">
                {activeDatum ? activeDatum.label : "Total"}
              </span>
              <span className="font-heading text-headline-sm font-bold tabular-nums text-text-primary">
                {formatVolumeKm(activeDatum ? activeDatum.volumeMeters : totalVolumeMeters)}
              </span>
            </div>
          </div>
        )}

        {items.length > 0 && (
          <>
            <p
              aria-live="polite"
              className="min-h-5 text-body-sm text-text-secondary tabular-nums"
            >
              {activeDatum
                ? `${activeDatum.label}: ${formatVolumeKm(activeDatum.volumeMeters)} · ${
                    activeDatum.completedSessionsCount === 1
                      ? "1 sesión"
                      : `${activeDatum.completedSessionsCount.toLocaleString("es-ES")} sesiones`
                  } · ${formatSharePercent(activeDatum.sharePercent)}`
                : "Pulsa o selecciona un tipo de sesión para filtrar el panel."}
            </p>

            <ul className="grid grid-cols-1 gap-2">
              {items.map((item) => {
                const isSelected = filters.sessionType === item.sessionType;
                return (
                  <li key={item.sessionType}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      disabled={isPending}
                      onFocus={() => setInspectedType(item.sessionType)}
                      onMouseEnter={() => setInspectedType(item.sessionType)}
                      onClick={() => handleToggleSessionType(item.sessionType)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded border px-3 py-2 text-left text-body-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt disabled:opacity-50",
                        isSelected
                          ? "border-volt bg-volt/10 text-text-primary"
                          : "border-border-subtle bg-surface-overlay/50 text-text-secondary hover:border-border-strong hover:text-text-primary",
                      )}
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "size-2.5 shrink-0 rounded-full",
                            SESSION_TYPE_DOT_CLASSES[item.sessionType],
                          )}
                        />
                        <span className="truncate font-medium text-text-primary">
                          {item.label}
                        </span>
                      </span>
                      <span className="shrink-0 font-heading tabular-nums text-text-primary">
                        {formatVolumeKm(item.volumeMeters)} ({formatSharePercent(item.sharePercent)})
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </figure>
    </Card>
  );
}
