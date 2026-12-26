export type AnalyticsTooltipRow = {
  label: string;
  value: string;
  emphasize?: boolean;
};

export type AnalyticsChartTooltipProps = {
  title: string;
  rows: readonly AnalyticsTooltipRow[];
};

/**
 * Shared Kinetic Obsidian tooltip shell used by the Recharts analytics graphs.
 */
export function AnalyticsChartTooltip({
  title,
  rows,
}: AnalyticsChartTooltipProps) {
  return (
    <div className="rounded border border-border-strong bg-surface-overlay p-3 text-body-sm text-text-primary">
      <p className="font-heading font-semibold text-text-primary">{title}</p>
      <dl className="mt-1.5 flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4">
            <dt className="text-text-secondary">{row.label}</dt>
            <dd
              className={
                row.emphasize
                  ? "font-heading font-semibold tabular-nums"
                  : "font-heading tabular-nums"
              }
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
