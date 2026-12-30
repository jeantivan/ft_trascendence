"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";
import type { IconName } from "./icons";

export interface RadioGroupOption {
  value: string;
  label: ReactNode;
  description?: string;
  disabled?: boolean;
  icon?: IconName;
}

export interface RadioGroupProps {
  options: ReadonlyArray<RadioGroupOption>;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  name?: string;
  orientation?: "vertical" | "horizontal";
  variant?: "default" | "card";
  disabled?: boolean;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  id?: string;
  className?: string;
}

export function RadioGroup({
  options,
  value,
  defaultValue = "",
  onValueChange,
  name,
  orientation = "vertical",
  variant = "default",
  disabled = false,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  id,
  className,
}: RadioGroupProps) {
  const generatedId = useId();
  const groupName = name ?? `radiogroup-${generatedId}`;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : internalValue;
  const isInvalid = Boolean(ariaInvalid && ariaInvalid !== "false");
  const isCard = variant === "card";

  function handleSelect(option: RadioGroupOption) {
    if (disabled || option.disabled) return;
    if (!isControlled) {
      setInternalValue(option.value);
    }
    onValueChange?.(option.value);
  }

  return (
    <div
      id={id}
      role="radiogroup"
      aria-invalid={ariaInvalid}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      className={cn(
        orientation === "horizontal"
          ? isCard
            ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
            : "flex flex-wrap gap-4"
          : "flex flex-col gap-3",
        isInvalid && "rounded border border-rpe-max p-2",
        className,
      )}
    >
      {options.map((option, index) => {
        const isChecked = currentValue === option.value;
        const isOptionDisabled = disabled || Boolean(option.disabled);
        const optionId = `${generatedId}-${index}`;
        const labelId = `${optionId}-label`;
        const descriptionId = option.description
          ? `${optionId}-description`
          : undefined;

        const radioIndicator = (
          <span
            aria-hidden="true"
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors motion-reduce:transition-none",
              isChecked
                ? "border-volt bg-surface-overlay"
                : "border-border-strong bg-surface-overlay",
            )}
          >
            {isChecked && <span className="size-2.5 rounded-full bg-volt" />}
          </span>
        );

        return (
          <label
            key={option.value}
            htmlFor={optionId}
            className={cn(
              "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-volt",
              isCard
                ? cn(
                    "flex min-h-12 min-w-0 items-center justify-between gap-3 rounded border p-4 transition-colors motion-reduce:transition-none",
                    isChecked
                      ? "border-volt bg-volt/5"
                      : "border-border-subtle bg-surface-elevated",
                    isOptionDisabled
                      ? "cursor-not-allowed opacity-50"
                      : "cursor-pointer hover:border-border-strong hover:bg-surface-overlay",
                  )
                : cn(
                    "flex min-h-11 items-center gap-3 rounded py-2 sm:min-h-0 sm:items-start sm:py-1",
                    isOptionDisabled
                      ? "cursor-not-allowed opacity-50"
                      : "cursor-pointer",
                  ),
            )}
          >
            <input
              id={optionId}
              type="radio"
              name={groupName}
              value={option.value}
              checked={isChecked}
              disabled={isOptionDisabled}
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              onChange={() => handleSelect(option)}
              className="sr-only"
            />

            {!isCard && <span className="mt-0.5">{radioIndicator}</span>}

            <span className={cn("flex min-w-0", isCard ? "items-start gap-3" : "flex-col gap-0.5")}>
              {isCard && option.icon && (
                <Icon
                  name={option.icon}
                  size={20}
                  className={cn(
                    "mt-0.5 shrink-0",
                    isChecked ? "text-volt" : "text-text-secondary",
                  )}
                />
              )}
              <span className="flex min-w-0 flex-col gap-0.5">
                <span
                  id={labelId}
                  className={cn(
                    isCard
                      ? "font-heading text-body-md font-semibold text-text-primary"
                      : "flex items-center gap-2 text-body-md font-medium text-text-primary",
                  )}
                >
                  {!isCard && option.icon && (
                    <Icon
                      name={option.icon}
                      size={16}
                      className={cn(
                        "shrink-0",
                        isChecked ? "text-volt" : "text-text-secondary",
                      )}
                    />
                  )}
                  <span>{option.label}</span>
                </span>
                {option.description && (
                  <span
                    id={descriptionId}
                    className="text-body-sm text-text-secondary"
                  >
                    {option.description}
                  </span>
                )}
              </span>
            </span>

            {isCard && radioIndicator}
          </label>
        );
      })}
    </div>
  );
}
