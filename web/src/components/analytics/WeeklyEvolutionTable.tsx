import {
  formatAverageRpe,
  formatPaceOrDash,
  formatVolumeKm,
  formatWeekRangeLabel,
  toRpeBadgeValue,
} from "@/components/analytics/format";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { RpeBadge } from "@/components/ui/RpeBadge";
import type { WeeklyEvolutionPoint } from "@/lib/analytics/weekly-evolution";
import { cn } from "@/lib/cn";

export type WeeklyEvolutionTableProps = {
  weeks: readonly WeeklyEvolutionPoint[];
  hasHealthConsent: boolean;
};

/**
 * Chronological weekly analytics breakdown table, including pace and hiding RPE when health consent is off.
 */
export function WeeklyEvolutionTable({ weeks, hasHealthConsent }: WeeklyEvolutionTableProps) {
  const orderedWeeks = [...weeks].reverse();

  return (
    <Card as="section" aria-labelledby="weekly-evolution-table-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="weekly-evolution-table-heading"
          className="font-heading text-headline-sm text-text-primary"
        >
          Detalle semanal
        </h2>
        <span className="font-heading text-label-caps uppercase text-text-muted">
          Más reciente primero
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border-subtle">
              <th
                scope="col"
                className="whitespace-nowrap pb-3 pr-4 font-heading text-label-caps uppercase text-text-secondary"
              >
                Semana
              </th>
              <th
                scope="col"
                className="whitespace-nowrap px-4 pb-3 text-right font-heading text-label-caps uppercase text-text-secondary"
              >
                Volumen
              </th>
              <th
                scope="col"
                className="whitespace-nowrap px-4 pb-3 text-right font-heading text-label-caps uppercase text-text-secondary"
              >
                Sesiones
              </th>
              <th
                scope="col"
                className={cn(
                  "whitespace-nowrap pb-3 text-right font-heading text-label-caps uppercase text-text-secondary",
                  hasHealthConsent ? "px-4" : "pl-4",
                )}
              >
                Ritmo medio
              </th>
              {hasHealthConsent && (
                <th
                  scope="col"
                  className="whitespace-nowrap pb-3 pl-4 text-right font-heading text-label-caps uppercase text-text-secondary"
                >
                  RPE medio
                </th>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-border-subtle">
            {orderedWeeks.map((week) => {
              const isCurrent = week.isCurrentWeek;

              return (
                <tr key={week.weekStart} className={cn(isCurrent && "bg-surface-overlay/50")}>
                  <td className="whitespace-nowrap py-3 pr-4 text-body-sm text-text-primary">
                    <div className="inline-flex items-center gap-2">
                      <span className={cn("tabular-nums", isCurrent && "font-semibold")}>
                        {formatWeekRangeLabel(week.weekStart)}
                      </span>
                      {isCurrent && <Badge variant="info">Actual</Badge>}
                    </div>
                  </td>

                  <td
                    className={cn(
                      "whitespace-nowrap px-4 py-3 text-right font-heading text-body-sm tabular-nums",
                      isCurrent
                        ? "font-semibold text-volt"
                        : week.volumeMeters > 0
                          ? "text-text-primary"
                          : "text-text-muted",
                    )}
                  >
                    {formatVolumeKm(week.volumeMeters)}
                  </td>

                  <td
                    className={cn(
                      "whitespace-nowrap px-4 py-3 text-right font-heading text-body-sm tabular-nums",
                      week.completedSessionsCount > 0 ? "text-text-primary" : "text-text-muted",
                    )}
                  >
                    {week.completedSessionsCount.toLocaleString("es-ES")}
                  </td>

                  <td
                    className={cn(
                      "whitespace-nowrap py-3 text-right font-heading text-body-sm tabular-nums",
                      week.averagePaceSecondsPerKm !== null ? "text-session-rodaje" : "text-text-muted",
                      hasHealthConsent ? "px-4" : "pl-4",
                    )}
                  >
                    {formatPaceOrDash(week.averagePaceSecondsPerKm)}
                  </td>

                  {hasHealthConsent && (
                    <td className="whitespace-nowrap py-3 pl-4 text-right text-body-sm tabular-nums">
                      {week.averageRpe !== null ? (
                        <div className="inline-flex items-center justify-end gap-2">
                          <RpeBadge value={toRpeBadgeValue(week.averageRpe)} shape="circle" />
                          <span className="font-heading text-text-primary tabular-nums">
                            {formatAverageRpe(week.averageRpe)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-text-muted tabular-nums">—</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
