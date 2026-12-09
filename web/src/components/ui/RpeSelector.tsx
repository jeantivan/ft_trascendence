"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import {
  RPE_DESCRIPTORS,
  RPE_VALUES,
  rpeTierOf,
  type RpeTier,
  type RpeValue,
} from "@/lib/training/rpe";

export type { RpeValue };

export interface RpeSelectorProps {
  value?: RpeValue | null;
  defaultValue?: RpeValue | null;
  onChange?: (value: RpeValue | null) => void;
  name?: string;
  clearable?: boolean;
  showTierLabel?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  id?: string;
  className?: string;
}

const UNSELECTED_ACCENTS: Record<RpeTier, string> = {
  low: "border-b-2 border-b-rpe-low/60",
  moderate: "border-b-2 border-b-rpe-moderate/60",
  hard: "border-b-2 border-b-rpe-hard/60",
  max: "border-b-2 border-b-rpe-max/60",
};

const FILLED_TIERS: Record<RpeTier, string> = {
  low: "border-rpe-low bg-rpe-low/20 text-rpe-low",
  moderate: "border-rpe-moderate bg-rpe-moderate/20 text-rpe-moderate",
  hard: "border-rpe-hard bg-rpe-hard/20 text-rpe-hard",
  max: "border-rpe-max bg-rpe-max/20 text-rpe-max",
};

const ACTIVE_TIERS: Record<RpeTier, string> = {
  low: "border-rpe-low bg-rpe-low/30 text-text-primary ring-2 ring-text-primary font-bold",
  moderate: "border-rpe-moderate bg-rpe-moderate/30 text-text-primary ring-2 ring-text-primary font-bold",
  hard: "border-rpe-hard bg-rpe-hard/30 text-text-primary ring-2 ring-text-primary font-bold",
  max: "border-rpe-max bg-rpe-max/30 text-text-primary ring-2 ring-text-primary font-bold",
};

const TIER_LEGEND: ReadonlyArray<{ label: string; dotClass: string }> = [
  { label: "1–3 Suave", dotClass: "bg-rpe-low" },
  { label: "4–6 Moderado", dotClass: "bg-rpe-moderate" },
  { label: "7–8 Duro", dotClass: "bg-rpe-hard" },
  { label: "9–10 Extenuante", dotClass: "bg-rpe-max" },
];

function nextRpeStep(current: RpeValue | null, delta: 1 | -1): RpeValue {
  if (current === null) {
    return delta === 1 ? 1 : 10;
  }
  const index = (current - 1 + delta + RPE_VALUES.length) % RPE_VALUES.length;
  return RPE_VALUES[index];
}

// Purely visual health-data selector: never logs, persists, or triggers side effects.
export function RpeSelector({
  value,
  defaultValue = null,
  onChange,
  name,
  clearable = true,
  showTierLabel = true,
  disabled = false,
  readOnly = false,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  id,
  className,
}: RpeSelectorProps) {
  const [internalValue, setInternalValue] = useState<RpeValue | null>(defaultValue);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : internalValue;
  const isInvalid = Boolean(ariaInvalid && ariaInvalid !== "false");
  const interactive = !disabled && !readOnly;

  function commitValue(nextValue: RpeValue | null) {
    if (!interactive) return;
    if (!isControlled) {
      setInternalValue(nextValue);
    }
    onChange?.(nextValue);
  }

  function focusSegment(targetValue: RpeValue) {
    buttonRefs.current[targetValue - 1]?.focus();
  }

  function handleSegmentClick(segmentValue: RpeValue) {
    if (!interactive) return;
    if (currentValue === segmentValue) {
      if (clearable) {
        commitValue(null);
      }
      return;
    }
    commitValue(segmentValue);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!interactive || event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = nextRpeStep(currentValue, 1);
      commitValue(next);
      focusSegment(next);
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      const prev = nextRpeStep(currentValue, -1);
      commitValue(prev);
      focusSegment(prev);
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      commitValue(1);
      focusSegment(1);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      commitValue(10);
      focusSegment(10);
      return;
    }

    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      const mapped: RpeValue =
        event.key === "0" ? 10 : (Number.parseInt(event.key, 10) as RpeValue);
      commitValue(mapped);
      focusSegment(mapped);
      return;
    }

    if ((event.key === "Backspace" || event.key === "Delete") && clearable) {
      event.preventDefault();
      commitValue(null);
    }
  }

  const rovingTarget: RpeValue = currentValue ?? 1;

  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      <div
        id={id}
        role="radiogroup"
        aria-invalid={ariaInvalid}
        aria-readonly={readOnly || undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(
          "grid grid-cols-5 gap-1.5 sm:grid-cols-10",
          isInvalid && "rounded border border-rpe-max p-2",
        )}
      >
        {RPE_VALUES.map((segmentValue, index) => {
          const tier = rpeTierOf(segmentValue);
          const descriptor = RPE_DESCRIPTORS[segmentValue];
          const isChecked = currentValue === segmentValue;
          const isFilled = currentValue !== null && segmentValue <= currentValue;

          return (
            <button
              key={segmentValue}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={isChecked}
              aria-label={`RPE ${segmentValue} · ${descriptor.label}`}
              tabIndex={disabled ? -1 : segmentValue === rovingTarget ? 0 : -1}
              disabled={disabled}
              onClick={() => handleSegmentClick(segmentValue)}
              onKeyDown={handleKeyDown}
              className={cn(
                "flex min-h-12 min-w-0 items-center justify-center rounded border px-1 font-heading text-body-md tabular-nums transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt disabled:cursor-not-allowed disabled:opacity-50",
                isChecked
                  ? ACTIVE_TIERS[tier]
                  : isFilled
                    ? FILLED_TIERS[tier]
                    : cn(
                        "border-border-subtle bg-surface-overlay text-text-secondary",
                        UNSELECTED_ACCENTS[tier],
                      ),
                interactive &&
                  !isChecked &&
                  "cursor-pointer hover:border-border-strong hover:text-text-primary",
                readOnly && "cursor-default",
              )}
            >
              {segmentValue}
            </button>
          );
        })}
      </div>

      {name && (
        <input
          type="hidden"
          name={name}
          value={currentValue !== null ? String(currentValue) : ""}
          disabled={disabled || currentValue === null}
        />
      )}

      {showTierLabel && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-text-secondary">
          {TIER_LEGEND.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", item.dotClass)}
              />
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
