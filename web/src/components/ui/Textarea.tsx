import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

// #260: at least 96px tall and resizable only in height
const base =
  "min-h-24 resize-y rounded border bg-surface-overlay px-3 py-3 text-text-primary focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50";

const normal = "border-border-subtle focus:border-volt focus-visible:outline-volt";
// DESIGN.md no define el foco con error: rojo, como en Input y Select.
const invalid = "border-rpe-max focus:border-rpe-max focus-visible:outline-rpe-max";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  const isInvalid = props["aria-invalid"] === true || props["aria-invalid"] === "true";
  return <textarea className={cn(base, isInvalid ? invalid : normal, className)} {...props} />;
}
