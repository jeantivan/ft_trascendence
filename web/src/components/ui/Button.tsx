import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const variants = {
  primary: "bg-volt text-surface-base hover:scale-[1.01] hover:shadow-button-glow",
  ghost:
    "border border-border-strong text-text-primary hover:border-volt hover:bg-volt/5 hover:text-volt",
  // Red focus, as the delete button had before the Button component. DESIGN.md does not
  // say; Marta proposes it. Uses bg-surface-base (#090D12, DESIGN.md token) instead of
  // bg-surface-overlay (#1E2638) so #EF4444 text clears WCAG AA contrast (> 4.5:1) (#471)
  destructive:
    "border border-rpe-max bg-surface-base text-rpe-max hover:shadow-error-glow focus-visible:outline-rpe-max",
};

const sizes = {
  md: "min-h-12 px-4 py-2 sm:px-6",
  sm: "min-h-11 px-3 py-1.5 text-body-sm sm:min-h-9",
};

const base =
  "inline-flex items-center justify-center rounded text-center font-heading font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt disabled:pointer-events-none disabled:opacity-50";

type Variant = keyof typeof variants;
type Size = keyof typeof sizes;
type LinkProps = ComponentProps<typeof Link> & { variant?: Variant; size?: Size };
type NativeProps = ComponentProps<"button"> & { variant?: Variant; size?: Size; href?: undefined };

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: LinkProps | NativeProps) {
  const classes = cn(base, sizes[size], variants[variant], className);

  if (props.href !== undefined) {
    return <Link {...props} className={classes} />;
  }
  return <button type="button" {...props} className={classes} />;
}
