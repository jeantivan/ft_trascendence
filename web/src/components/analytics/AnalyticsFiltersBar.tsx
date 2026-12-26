"use client";

import { type ChangeEvent, type FormEvent, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SessionType } from "@/generated/prisma/enums";
import { SESSION_TYPE_OPTIONS } from "@/components/training/format";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Select, type SelectOption } from "@/components/ui/Select";
import {
  type AnalyticsDashboardTarget,
  type AnalyticsFilters,
  type AnalyticsPresetWeeks,
  buildDashboardHref,
  type CustomDateRangeValidationError,
  getDefaultAnalyticsFilters,
  hasActiveAnalyticsFilters,
  validateCustomDateRangeDetailed,
  withAnalyticsSessionType,
} from "@/lib/analytics/filters";

export type AnalyticsFiltersBarProps = AnalyticsDashboardTarget;

type PeriodSelectValue = "4" | "6" | "12" | "custom";

const PERIOD_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: "4", label: "Últimas 4 semanas" },
  { value: "6", label: "Últimas 6 semanas" },
  { value: "12", label: "Últimas 12 semanas" },
  { value: "custom", label: "Personalizado" },
];

const SESSION_TYPE_FILTER_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: "", label: "Todos" },
  ...SESSION_TYPE_OPTIONS,
];

function serializeRangeKey(filters: AnalyticsFilters): string {
  return filters.mode === "custom"
    ? `custom-${filters.from}-${filters.to}`
    : `preset-${filters.weeks}`;
}

/**
 * URL-synced analytics filter bar (date range presets/custom + SessionType + reset).
 */
export function AnalyticsFiltersBar({
  orgId,
  athleteId,
  filters,
}: AnalyticsFiltersBarProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const committedRangeKey = serializeRangeKey(filters);
  const [prevRangeKey, setPrevRangeKey] = useState(committedRangeKey);
  const [periodValue, setPeriodValue] = useState<PeriodSelectValue>(
    filters.mode === "custom"
      ? "custom"
      : (String(filters.weeks) as PeriodSelectValue),
  );
  const [fromDraft, setFromDraft] = useState(
    filters.mode === "custom" ? filters.from : "",
  );
  const [toDraft, setToDraft] = useState(
    filters.mode === "custom" ? filters.to : "",
  );
  const [customError, setCustomError] =
    useState<CustomDateRangeValidationError | null>(null);

  if (committedRangeKey !== prevRangeKey) {
    setPrevRangeKey(committedRangeKey);
    setPeriodValue(
      filters.mode === "custom"
        ? "custom"
        : (String(filters.weeks) as PeriodSelectValue),
    );
    setFromDraft(filters.mode === "custom" ? filters.from : "");
    setToDraft(filters.mode === "custom" ? filters.to : "");
    setCustomError(null);
  }

  const showReset = hasActiveAnalyticsFilters(filters);
  const fromError =
    customError?.field === "from" ? customError.message : undefined;
  const toError =
    customError?.field === "to" ? customError.message : undefined;

  function navigateWithFilters(nextFilters: AnalyticsFilters) {
    startTransition(() => {
      router.push(
        buildDashboardHref({
          orgId,
          athleteId,
          filters: nextFilters,
        }),
        { scroll: false },
      );
    });
  }

  function handlePeriodChange(event: ChangeEvent<HTMLSelectElement>) {
    const nextValue = event.target.value as PeriodSelectValue;
    setPeriodValue(nextValue);
    setCustomError(null);

    if (nextValue === "custom") {
      return;
    }

    const weeks = Number.parseInt(nextValue, 10) as AnalyticsPresetWeeks;
    navigateWithFilters({
      mode: "preset",
      weeks,
      ...(filters.sessionType !== undefined
        ? { sessionType: filters.sessionType }
        : {}),
    });
  }

  function handleSessionTypeChange(event: ChangeEvent<HTMLSelectElement>) {
    const rawValue = event.target.value;
    const nextSessionType =
      rawValue === "" ? undefined : (rawValue as SessionType);

    // Preserve the committed filters prop period (never unapplied draft dates).
    navigateWithFilters(withAnalyticsSessionType(filters, nextSessionType));
  }

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateCustomDateRangeDetailed(fromDraft, toDraft);
    if (validationError !== null) {
      setCustomError(validationError);
      return;
    }

    setCustomError(null);
    navigateWithFilters({
      mode: "custom",
      from: fromDraft.trim(),
      to: toDraft.trim(),
      ...(filters.sessionType !== undefined
        ? { sessionType: filters.sessionType }
        : {}),
    });
  }

  function handleReset() {
    const defaults = getDefaultAnalyticsFilters();
    setPeriodValue(
      defaults.mode === "custom"
        ? "custom"
        : (String(defaults.weeks) as PeriodSelectValue),
    );
    setFromDraft("");
    setToDraft("");
    setCustomError(null);
    navigateWithFilters(defaults);
  }

  return (
    <Card as="section" aria-labelledby="analytics-filters-heading">
      <h2 id="analytics-filters-heading" className="sr-only">
        Filtros de analítica
      </h2>
      <form
        onSubmit={handleCustomSubmit}
        noValidate
        aria-busy={isPending}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-end">
          <div className="w-full sm:w-56">
            <FormField label="Periodo" htmlFor="analytics-period-select">
              <Select
                id="analytics-period-select"
                value={periodValue}
                options={PERIOD_OPTIONS}
                onChange={handlePeriodChange}
              />
            </FormField>
          </div>

          <div className="w-full sm:w-56">
            <FormField
              label="Tipo de sesión"
              htmlFor="analytics-session-type-select"
            >
              <Select
                id="analytics-session-type-select"
                value={filters.sessionType ?? ""}
                options={SESSION_TYPE_FILTER_OPTIONS}
                onChange={handleSessionTypeChange}
              />
            </FormField>
          </div>

          {periodValue === "custom" && (
            <>
              <div className="w-full sm:w-44">
                <FormField
                  label="Desde"
                  htmlFor="analytics-from-date"
                  error={fromError}
                >
                  <Input
                    id="analytics-from-date"
                    type="date"
                    value={fromDraft}
                    disabled={isPending}
                    onChange={(event) => {
                      setFromDraft(event.target.value);
                      if (customError) setCustomError(null);
                    }}
                  />
                </FormField>
              </div>

              <div className="w-full sm:w-44">
                <FormField
                  label="Hasta"
                  htmlFor="analytics-to-date"
                  error={toError}
                >
                  <Input
                    id="analytics-to-date"
                    type="date"
                    value={toDraft}
                    disabled={isPending}
                    onChange={(event) => {
                      setToDraft(event.target.value);
                      if (customError) setCustomError(null);
                    }}
                  />
                </FormField>
              </div>

              <Button type="submit" variant="primary" disabled={isPending}>
                Aplicar
              </Button>
            </>
          )}

          {showReset && (
            <Button
              variant="ghost"
              disabled={isPending}
              onClick={handleReset}
              className="md:ml-auto"
            >
              Restablecer filtros
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
