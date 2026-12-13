import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Textarea } from "@/components/ui/Textarea";

describe("Textarea", () => {
  it("renders a textarea and passes through its native props", () => {
    render(<Textarea name="body" maxLength={2000} required />);
    const textarea = screen.getByRole("textbox");
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveAttribute("name", "body");
    expect(textarea).toHaveAttribute("maxLength", "2000");
    expect(textarea).toBeRequired();
  });

  it("is at least 96px tall, grows only vertically and lets className override it", () => {
    render(<Textarea className="px-margin" />);
    const textarea = screen.getByRole("textbox");
    expect(textarea).toHaveClass(
      "min-h-24",
      "resize-y",
      "border-border-subtle",
      "bg-surface-overlay",
      "py-3",
      "px-margin"
    );
    expect(textarea).not.toHaveClass("px-3");
  });

  it("focuses in volt", () => {
    render(<Textarea />);
    expect(screen.getByRole("textbox")).toHaveClass(
      "focus:border-volt",
      "focus-visible:outline-2",
      "focus-visible:outline-volt"
    );
  });

  it.each([
    { label: 'the string "true"', value: "true" },
    { label: "the boolean true", value: true },
  ] as const)("shows a red border and focuses in red when aria-invalid is $label", ({ value }) => {
    render(<Textarea aria-invalid={value} />);
    const textarea = screen.getByRole("textbox");
    expect(textarea).toHaveClass("border-rpe-max", "focus:border-rpe-max", "focus-visible:outline-rpe-max");
    expect(textarea).not.toHaveClass(
      "border-border-subtle",
      "focus:border-volt",
      "focus-visible:outline-volt"
    );
  });

  it("looks disabled and shows a not-allowed cursor", () => {
    render(<Textarea disabled />);
    const textarea = screen.getByRole("textbox");
    expect(textarea).toBeDisabled();
    expect(textarea).toHaveClass("disabled:opacity-50", "disabled:cursor-not-allowed");
  });
});
