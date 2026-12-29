import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NavLink } from "@/components/NavLink";

const mockPathname = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname(),
}));

describe("NavLink", () => {
  it("marks the current page with aria-current", () => {
    mockPathname.mockReturnValue("/club");
    render(<NavLink href="/club" label="Club" />);
    expect(screen.getByRole("link", { name: "Club" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("does not set aria-current on another page", () => {
    mockPathname.mockReturnValue("/events");
    render(<NavLink href="/club" label="Club" />);
    expect(screen.getByRole("link", { name: "Club" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("does not mark a route with a similar prefix", () => {
    mockPathname.mockReturnValue("/events-old");
    render(<NavLink href="/events" label="Eventos" />);
    expect(screen.getByRole("link", { name: "Eventos" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks a subroute as active", () => {
    mockPathname.mockReturnValue("/events/12");
    render(<NavLink href="/events" label="Eventos" />);
    expect(screen.getByRole("link", { name: "Eventos" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("renders the decorative icon when icon is passed", () => {
    mockPathname.mockReturnValue("/events");
    render(<NavLink href="/events" label="Eventos" icon="calendar" />);
    const link = screen.getByRole("link", { name: "Eventos" });
    const svg = link.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });
});
