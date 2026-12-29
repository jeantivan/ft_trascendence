import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PublicHeader } from "@/components/PublicHeader";

describe("PublicHeader", () => {
  it("links to the app with a fixed route, without depending on history", () => {
    render(<PublicHeader />);
    expect(
      screen.getByRole("link", { name: "Volver a la aplicación" }),
    ).toHaveAttribute("href", "/dashboard");
  });

  it("includes neither menu nor sidebar navigation", () => {
    render(<PublicHeader />);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
