import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownDocument } from "@/components/MarkdownDocument";

describe("MarkdownDocument", () => {
  it("converts the privacy-policy.md link to /privacy and leaves other links unchanged", () => {
    render(
      <MarkdownDocument>
        {"Lee la [Política](privacy-policy.md) y [otra](https://example.com)."}
      </MarkdownDocument>,
    );
    expect(screen.getByRole("link", { name: "Política" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.getByRole("link", { name: "otra" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
  });

  it("renders tables inside a horizontally scrollable container", () => {
    render(
      <MarkdownDocument>
        {"| Dato | Plazo |\n|---|---|\n| Mensajes | 12 meses |"}
      </MarkdownDocument>,
    );
    const table = screen.getByRole("table");
    expect(table.parentElement).toHaveClass("overflow-x-auto");
  });
});
