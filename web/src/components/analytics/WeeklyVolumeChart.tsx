import {
  formatVolumeKm,
  formatVolumeKmNumber,
  formatWeekRangeLabel,
  formatWeekShortLabel,
} from "@/components/analytics/format";
import { Card } from "@/components/ui/Card";
import type { WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";
import { cn } from "@/lib/cn";

export type WeeklyVolumeChartProps = {
  weeks: readonly WeeklyEvolutionPoint[];
  volumeAlertTriggered: boolean;
};

/**
 * Pure SSR HTML/CSS 6-week bar chart showing completed weekly running volume.
 */
export function WeeklyVolumeChart({ weeks, volumeAlertTriggered }: WeeklyVolumeChartProps) {
  const maxMeters = Math.max(...weeks.map((w) => w.volumeMeters), 0);

  return (
    <Card as="section" aria-labelledby="weekly-volume-chart-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="weekly-volume-chart-heading"
          className="font-heading text-headline-sm text-text-primary"
        >
          Evolución de volumen (6 semanas)
        </h2>
        <ul className="flex flex-wrap items-center gap-4 text-body-sm text-text-secondary">
          <li className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-sm bg-session-rodaje" />
            <span>Semanas anteriores</span>
          </li>
          <li className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-2.5 rounded-sm",
                volumeAlertTriggered ? "bg-volume-alert" : "bg-volt",
              )}
            />
            <span>{volumeAlertTriggered ? "Volume Alert (>10%)" : "Semana actual"}</span>
          </li>
        </ul>
      </div>

      <figure className="flex flex-col gap-3">
        <figcaption className="sr-only">
          {`Evolución del volumen semanal de las últimas ${weeks.length} semanas: ${weeks
            .map((w) => `${formatWeekRangeLabel(w.weekStart)}: ${formatVolumeKm(w.volumeMeters)}`)
            .join("; ")}.`}
        </figcaption>

        {maxMeters > 0 && (
          <div className="flex items-center gap-3">
            <span className="shrink-0 font-heading text-body-sm text-text-muted tabular-nums">
              {formatVolumeKm(maxMeters)}
            </span>
            <div
              aria-hidden="true"
              className="flex-1 border-t border-dashed border-border-subtle"
            />
          </div>
        )}

        <div className="grid grid-cols-6 items-end gap-2 sm:gap-4">
          {weeks.map((week, index) => {
            const isCurrent = index === weeks.length - 1;
            const heightPercent =
              maxMeters > 0 && week.volumeMeters > 0
                ? Math.max(6, Math.round((week.volumeMeters / maxMeters) * 100))
                : 0;
            const sessionsLabel =
              week.completedSessionsCount === 1
                ? "1 sesión completada"
                : `${week.completedSessionsCount} sesiones completadas`;
            const barAriaLabel = `Semana ${formatWeekRangeLabel(week.weekStart)}: ${formatVolumeKm(week.volumeMeters)}, ${sessionsLabel}`;

            return (
              <div key={week.weekStart} className="flex min-w-0 flex-col items-center gap-2">
                <span
                  className={cn(
                    "font-heading text-body-sm tabular-nums",
                    isCurrent ? "font-semibold text-text-primary" : "text-text-secondary",
                  )}
                >
                  {formatVolumeKmNumber(week.volumeMeters)}
                </span>

                <div className="flex h-36 w-full items-end border-b border-border-subtle sm:h-44">
                  {week.volumeMeters > 0 ? (
                    <div
                      role="img"
                      aria-label={barAriaLabel}
                      style={{ height: `${heightPercent}%` }}
                      className={cn(
                        "mx-auto w-full max-w-14 rounded-t-sm transition-colors",
                        isCurrent && volumeAlertTriggered
                          ? "bg-volume-alert"
                          : isCurrent
                            ? "bg-volt"
                            : "bg-session-rodaje/80",
                      )}
                    />
                  ) : (
                    <div
                      role="img"
                      aria-label={barAriaLabel}
                      className="mx-auto h-1 w-full max-w-14 rounded-t-sm bg-surface-overlay"
                    />
                  )}
                </div>

                <div className="flex min-h-9 flex-col items-center justify-start gap-0.5 text-center">
                  <span
                    className={cn(
                      "font-heading text-body-sm tabular-nums",
                      isCurrent ? "font-semibold text-text-primary" : "text-text-muted",
                    )}
                  >
                    {formatWeekShortLabel(week.weekStart)}
                  </span>
                  {isCurrent && (
                    <span
                      className={cn(
                        "font-heading text-label-caps uppercase",
                        volumeAlertTriggered ? "text-volume-alert" : "text-volt",
                      )}
                    >
                      Actual
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </figure>
    </Card>
  );
}
