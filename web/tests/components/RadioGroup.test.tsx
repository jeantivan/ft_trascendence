import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RadioGroup, type RadioGroupOption } from "@/components/ui/RadioGroup";

const OPTIONS: readonly RadioGroupOption[] = [
  {
    value: "completed",
    label: "Completada con éxito",
    description: "Sesión ejecutada según lo previsto.",
    icon: "check",
  },
  {
    value: "incomplete",
    label: "No completada",
    description: "Interrumpida o no realizada.",
    icon: "warning",
  },
];

describe("RadioGroup", () => {
  it("supports uncontrolled selection and submits the chosen value in a form", () => {
    const { container } = render(
      <form>
        <RadioGroup
          name="completion"
          aria-label="Estado de finalización"
          defaultValue="completed"
          options={OPTIONS}
        />
      </form>,
    );

    const group = screen.getByRole("radiogroup", { name: "Estado de finalización" });
    expect(group).toBeInTheDocument();

    const completedRadio = screen.getByRole("radio", { name: "Completada con éxito" });
    const incompleteRadio = screen.getByRole("radio", { name: "No completada" });
    expect(completedRadio).toBeChecked();
    expect(incompleteRadio).not.toBeChecked();
    expect(completedRadio).toHaveAccessibleName("Completada con éxito");
    expect(completedRadio).toHaveAccessibleDescription("Sesión ejecutada según lo previsto.");

    const form = container.querySelector("form") as HTMLFormElement;
    expect(new FormData(form).get("completion")).toBe("completed");

    fireEvent.click(incompleteRadio);
    expect(incompleteRadio).toBeChecked();
    expect(new FormData(form).get("completion")).toBe("incomplete");
  });

  it("supports controlled mode with value and onValueChange", () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <RadioGroup
        aria-label="Estado"
        value="completed"
        onValueChange={onValueChange}
        options={OPTIONS}
      />,
    );

    const incompleteRadio = screen.getByRole("radio", { name: /no completada/i });
    fireEvent.click(incompleteRadio);
    expect(onValueChange).toHaveBeenCalledWith("incomplete");
    expect(screen.getByRole("radio", { name: /completada con éxito/i })).toBeChecked();

    rerender(
      <RadioGroup
        aria-label="Estado"
        value="incomplete"
        onValueChange={onValueChange}
        options={OPTIONS}
      />,
    );
    expect(incompleteRadio).toBeChecked();
  });

  it("styles card variant with volt highlight when selected and supports horizontal orientation", () => {
    render(
      <RadioGroup
        aria-label="Estado"
        variant="card"
        orientation="horizontal"
        value="completed"
        onValueChange={() => {}}
        options={OPTIONS}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "Estado" });
    expect(group).toHaveClass("sm:grid-cols-2");

    const completedLabel = screen
      .getByRole("radio", { name: /completada con éxito/i })
      .closest("label");
    const incompleteLabel = screen
      .getByRole("radio", { name: /no completada/i })
      .closest("label");

    expect(completedLabel).toHaveClass("border-volt", "bg-volt/5", "min-h-12");
    expect(incompleteLabel).toHaveClass("border-border-subtle", "bg-surface-elevated");
  });

  it("respects group disabled, per-option disabled, and aria-invalid", () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <RadioGroup
        aria-label="Estado"
        aria-invalid
        value="completed"
        onValueChange={onValueChange}
        options={[
          OPTIONS[0],
          { ...OPTIONS[1], disabled: true },
        ]}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "Estado" });
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(group).toHaveClass("border-rpe-max");

    const disabledOption = screen.getByRole("radio", { name: /no completada/i });
    expect(disabledOption).toBeDisabled();
    fireEvent.click(disabledOption);
    expect(onValueChange).not.toHaveBeenCalled();

    rerender(
      <RadioGroup
        aria-label="Estado"
        disabled
        value="completed"
        onValueChange={onValueChange}
        options={OPTIONS}
      />,
    );
    expect(screen.getByRole("radio", { name: /completada con éxito/i })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /no completada/i })).toBeDisabled();
  });
});
