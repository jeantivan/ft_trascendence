import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Forbidden from "@/app/forbidden";
import NotFound from "@/app/not-found";
import { ErrorNavButton } from "@/components/ErrorNavButton";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("not-found (404)", () => {
  it("shows 404 and links to Dashboard and Events", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "404" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(screen.getByRole("link", { name: "Ver próximos Events" })).toHaveAttribute(
      "href",
      "/events",
    );
  });
});

describe("forbidden (403)", () => {
  it("shows 403 and links to Dashboard", () => {
    render(<Forbidden />);
    expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  it("does not reveal which role grants access", () => {
    render(<Forbidden />);
    expect(screen.queryByText(/manager|admin|athlete/i)).toBeNull();
  });
});

describe("ErrorNavButton", () => {
  it("forces a full navigation when already on the same pathname with different query params", () => {
    window.history.replaceState(null, "", "/dashboard?athleteId=00000000-0000-4000-8000-000000000004");
    const onHardNavigate = vi.fn();

    render(
      <ErrorNavButton href="/dashboard" onHardNavigate={onHardNavigate}>
        Volver al Dashboard
      </ErrorNavButton>,
    );

    const link = screen.getByRole("link", { name: "Volver al Dashboard" });
    fireEvent.click(link);

    expect(onHardNavigate).toHaveBeenCalledWith(`${window.location.origin}/dashboard`);
  });

  it("keeps standard Next.js navigation when the pathname differs", () => {
    window.history.replaceState(null, "", "/events/inexistente");
    const onHardNavigate = vi.fn();
    let preventedByButton: boolean | undefined;

    render(
      <div
        onClick={(event) => {
          preventedByButton = event.defaultPrevented;
          event.preventDefault();
        }}
      >
        <ErrorNavButton href="/dashboard" onHardNavigate={onHardNavigate}>
          Volver al Dashboard
        </ErrorNavButton>
      </div>,
    );

    const link = screen.getByRole("link", { name: "Volver al Dashboard" });
    fireEvent.click(link);

    expect(preventedByButton).toBe(false);
    expect(onHardNavigate).not.toHaveBeenCalled();
  });
});
