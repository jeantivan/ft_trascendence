"use client";

import type { MouseEvent, ReactNode } from "react";
import { Button } from "@/components/ui/Button";

export interface ErrorNavButtonProps {
  href: string;
  variant?: "primary" | "ghost" | "destructive";
  children: ReactNode;
  onHardNavigate?: (href: string) => void;
}

/**
 * Navigation button for 404/403 pages. Performs a full navigation when the target
 * pathname matches the current pathname (e.g. `/dashboard?badParam` -> `/dashboard`)
 * because Next.js NotFound/Forbidden boundaries only reset on pathname changes.
 */
export function ErrorNavButton({
  href,
  variant = "primary",
  children,
  onHardNavigate,
}: ErrorNavButtonProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    const target = new URL(href, window.location.href);
    if (target.origin === window.location.origin && target.pathname === window.location.pathname) {
      event.preventDefault();
      if (onHardNavigate) {
        onHardNavigate(target.href);
      } else {
        window.location.assign(target.href);
      }
    }
  }

  return (
    <Button href={href} variant={variant} size="sm" className="w-full sm:w-auto" onClick={handleClick}>
      {children}
    </Button>
  );
}
