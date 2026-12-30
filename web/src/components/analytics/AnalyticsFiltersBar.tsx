"use client";

import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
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
  const showReset = hasActiveAnalyticsFilters(filters);
  const [prevRangeKey, setPrevRangeKey] = useState(committedRangeKey);
  const [prevHadActiveFilters, setPrevHadActiveFilters] = useState(showReset);
  const [keepCustomDraftOnNextSync, setKeepCustomDraftOnNextSync] =
    useState(false);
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

  // Tracks the most recent committed or in-flight filters so back-to-back changes
  // (e.g. period -> sessionType before the server responds) do not overwrite each other.
  // Depends on primitive filter values (not object identity) so an unrelated RSC
  // router.refresh() with the same URL does not clobber an in-flight navigation.
  const latestFiltersRef = useRef(filters);
  const filtersMode = filters.mode;
  const filtersWeeks = filters.mode === "preset" ? filters.weeks : undefined;
  const filtersFrom = filters.mode === "custom" ? filters.from : undefined;
  const filtersTo = filters.mode === "custom" ? filters.to : undefined;
  const filtersSessionType = filters.sessionType;

  useEffect(() => {
    latestFiltersRef.current =
      filtersMode === "custom"
        ? {
            mode: "custom",
            from: filtersFrom ?? "",
            to: filtersTo ?? "",
            ...(filtersSessionType !== undefined
              ? { sessionType: filtersSessionType }
              : {}),
          }
        : {
            mode: "preset",
            weeks: filtersWeeks ?? 6,
            ...(filtersSessionType !== undefined
              ? { sessionType: filtersSessionType }
              : {}),
          };
  }, [filtersMode, filtersWeeks, filtersFrom, filtersTo, filtersSessionType]);

  const externalResetToDefaults =
    prevHadActiveFilters && !showReset && !keepCustomDraftOnNextSync;
  if (committedRangeKey !== prevRangeKey || externalResetToDefaults) {
    setPrevRangeKey(committedRangeKey);
    setPeriodValue(
      filters.mode === "custom"
        ? "custom"
        : (String(filters.weeks) as PeriodSelectValue),
    );
    setFromDraft(filters.mode === "custom" ? filters.from : "");
    setToDraft(filters.mode === "custom" ? filters.to : "");
    setCustomError(null);
    if (keepCustomDraftOnNextSync) {
      setKeepCustomDraftOnNextSync(false);
    }
  }
  if (prevHadActiveFilters !== showReset) {
    setPrevHadActiveFilters(showReset);
    if (keepCustomDraftOnNextSync) {
      setKeepCustomDraftOnNextSync(false);
    }
  }

  const fromError =
    customError?.field === "from" ? customError.message : undefined;
  const toError =
    customError?.field === "to" ? customError.message : undefined;

  function navigateWithFilters(nextFilters: AnalyticsFilters) {
    latestFiltersRef.current = nextFilters;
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
    if (keepCustomDraftOnNextSync) {
      setKeepCustomDraftOnNextSync(false);
    }

    if (nextValue === "custom") {
      return;
    }

    const weeks = Number.parseInt(nextValue, 10) as AnalyticsPresetWeeks;
    const currentSessionType = latestFiltersRef.current.sessionType;
    navigateWithFilters({
      mode: "preset",
      weeks,
      ...(currentSessionType !== undefined
        ? { sessionType: currentSessionType }
        : {}),
    });
  }

  function handleSessionTypeChange(event: ChangeEvent<HTMLSelectElement>) {
    const rawValue = event.target.value;
    const nextSessionType =
      rawValue === "" ? undefined : (rawValue as SessionType);

    if (periodValue === "custom" && nextSessionType === undefined) {
      setKeepCustomDraftOnNextSync(true);
    }

    // Preserve the latest committed or in-flight period (never unapplied draft dates).
    navigateWithFilters(
      withAnalyticsSessionType(latestFiltersRef.current, nextSessionType),
    );
  }

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateCustomDateRangeDetailed(fromDraft, toDraft);
    if (validationError !== null) {
      setCustomError(validationError);
      return;
    }

    setCustomError(null);
    if (keepCustomDraftOnNextSync) {
      setKeepCustomDraftOnNextSync(false);
    }
    const currentSessionType = latestFiltersRef.current.sessionType;
    navigateWithFilters({
      mode: "custom",
      from: fromDraft.trim(),
      to: toDraft.trim(),
      ...(currentSessionType !== undefined
        ? { sessionType: currentSessionType }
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
    setKeepCustomDraftOnNextSync(false);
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
