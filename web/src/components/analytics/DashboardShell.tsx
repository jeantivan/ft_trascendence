import type { ReactNode } from "react";
import { ClubSelector } from "@/components/club/ClubSelector";
import type { DashboardClubOption } from "@/lib/analytics/dashboard-queries";
import { cn } from "@/lib/cn";

export interface DashboardShellProps {
  subtitle?: string;
  liveStatus?: ReactNode;
  clubs?: readonly DashboardClubOption[];
  activeClub?: DashboardClubOption;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Builds a `/dashboard`-scoped club link path preserving the active club query param.
 */
export function buildClubScopedHref(
  pathname: "/training" | "/club",
  orgId: string,
): string {
  return `${pathname}?orgId=${encodeURIComponent(orgId)}`;
}

/**
 * Shared SSR shell for `/dashboard` views with consistent header, max-width, and optional ClubSelector.
 */
export function DashboardShell({
  subtitle,
  liveStatus,
  clubs,
  activeClub,
  actions,
  children,
}: DashboardShellProps) {
  const hasRightSlot = Boolean((clubs && clubs.length >= 2 && activeClub) || actions);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header
        className={cn(
          "border-b border-border-subtle pb-6",
          hasRightSlot && "flex flex-wrap items-end justify-between gap-4",
        )}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">
              Dashboard
            </h1>
            {liveStatus}
          </div>
          {subtitle && (
            <p className="mt-1 wrap-anywhere text-body-sm text-text-secondary">{subtitle}</p>
          )}
        </div>

        {hasRightSlot && (
          <div className="flex flex-wrap items-end gap-4">
            {clubs && activeClub && (
              <ClubSelector
                clubs={clubs.map((c) => ({ orgId: c.id, name: c.name }))}
                currentOrgId={activeClub.id}
                path="/dashboard"
              />
            )}
            {actions}
          </div>
        )}
      </header>

      {children}
    </div>
  );
}
