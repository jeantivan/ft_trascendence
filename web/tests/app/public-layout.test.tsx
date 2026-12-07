import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PublicLayout from "@/app/(public)/layout";

describe("PublicLayout", () => {
  it("links to /privacy and /terms in the footer of public pages", () => {
    const { container } = render(
      <PublicLayout>
        <main>contenido</main>
      </PublicLayout>,
    );

    expect(container.querySelector('footer a[href="/privacy"]')).toBeInTheDocument();
    expect(container.querySelector('footer a[href="/terms"]')).toBeInTheDocument();
  });
});
