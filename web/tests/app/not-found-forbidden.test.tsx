import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Forbidden from "@/app/forbidden";
import NotFound from "@/app/not-found";
import { ErrorNavButton } from "@/components/ErrorNavButton";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("not-found (404)", () => {
  it("muestra el 404 y enlaza al Dashboard y a los Events", () => {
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
  it("muestra el 403 y enlaza al Dashboard", () => {
    render(<Forbidden />);
    expect(screen.getByRole("heading", { level: 1, name: "403" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  it("no revela qué rol da acceso", () => {
    render(<Forbidden />);
    expect(screen.queryByText(/manager|admin|athlete/i)).toBeNull();
  });
});

describe("ErrorNavButton", () => {
  it("fuerza navegación completa cuando ya estamos en el mismo pathname con otros query params", () => {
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

  it("deja navegación normal de Next.js cuando el pathname es distinto", () => {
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
