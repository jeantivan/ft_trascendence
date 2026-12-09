import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RpeSelector } from "@/components/ui/RpeSelector";

describe("RpeSelector", () => {
  it("renders 10 accessible radio segments with tier legend by default", () => {
    render(<RpeSelector aria-label="Esfuerzo percibido" />);

    const group = screen.getByRole("radiogroup", { name: "Esfuerzo percibido" });
    expect(group).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(10);

    for (let i = 1; i <= 10; i++) {
      expect(radios[i - 1]).toHaveAttribute("aria-checked", "false");
      expect(radios[i - 1]).toHaveTextContent(String(i));
      expect(radios[i - 1]).toHaveClass("min-h-12", "tabular-nums");
    }

    expect(screen.getByText(/1–3 Suave/)).toBeInTheDocument();
    expect(screen.getByText(/4–6 Moderado/)).toBeInTheDocument();
    expect(screen.getByText(/7–8 Duro/)).toBeInTheDocument();
    expect(screen.getByText(/9–10 Extenuante/)).toBeInTheDocument();
  });

  it("fills 1..N cumulatively by tier and supports clearable toggle in uncontrolled mode", () => {
    render(<RpeSelector aria-label="RPE" name="rpe" />);

    const rpe7 = screen.getByRole("radio", { name: /RPE 7/i });
    fireEvent.click(rpe7);

    expect(rpe7).toHaveAttribute("aria-checked", "true");
    expect(rpe7).toHaveClass("ring-2", "ring-text-primary", "border-rpe-hard");
    expect(screen.getByRole("radio", { name: /RPE 1\b/i })).toHaveClass("border-rpe-low", "bg-rpe-low/20");
    expect(screen.getByRole("radio", { name: /RPE 5\b/i })).toHaveClass("border-rpe-moderate", "bg-rpe-moderate/20");
    expect(screen.getByRole("radio", { name: /RPE 8\b/i })).toHaveClass("bg-surface-overlay", "border-border-subtle");

    // Clicking active value again clears it when clearable=true (default)
    fireEvent.click(rpe7);
    expect(rpe7).toHaveAttribute("aria-checked", "false");
  });

  it("supports controlled mode, clearable=false, and hidden form input", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <form>
        <RpeSelector
          aria-label="RPE"
          name="rpe"
          value={5}
          clearable={false}
          showTierLabel={false}
          onChange={onChange}
        />
      </form>,
    );

    expect(screen.queryByText(/1–3 Suave/)).toBeNull();
    const form = container.querySelector("form") as HTMLFormElement;
    expect(new FormData(form).get("rpe")).toBe("5");

    // Clicking active segment when clearable=false does not clear to null
    fireEvent.click(screen.getByRole("radio", { name: /RPE 5\b/i }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: /RPE 9\b/i }));
    expect(onChange).toHaveBeenCalledWith(9);

    rerender(
      <form>
        <RpeSelector
          aria-label="RPE"
          name="rpe"
          value={null}
          clearable={false}
          showTierLabel={false}
          onChange={onChange}
        />
      </form>,
    );
    expect(new FormData(form).get("rpe")).toBeNull();
  });

  it("supports keyboard navigation with arrows, Home/End, 1-9/0, and Backspace", () => {
    const onChange = vi.fn();
    render(<RpeSelector aria-label="RPE" defaultValue={null} onChange={onChange} />);

    const rpe1 = screen.getByRole("radio", { name: /RPE 1\b/i });
    rpe1.focus();

    fireEvent.keyDown(rpe1, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith(1);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 1\b/i }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith(2);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 2\b/i }), { key: "0" });
    expect(onChange).toHaveBeenLastCalledWith(10);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 10\b/i }), { key: "5" });
    expect(onChange).toHaveBeenLastCalledWith(5);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 5\b/i }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith(1);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 1\b/i }), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith(10);

    fireEvent.keyDown(screen.getByRole("radio", { name: /RPE 10\b/i }), { key: "Backspace" });
    expect(onChange).toHaveBeenLastCalledWith(null);

    // Modifier shortcuts (Ctrl/Meta/Alt) must not hijack browser shortcuts or change RPE
    onChange.mockClear();
    fireEvent.keyDown(rpe1, { key: "5", ctrlKey: true });
    fireEvent.keyDown(rpe1, { key: "5", metaKey: true });
    fireEvent.keyDown(rpe1, { key: "5", altKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("blocks interaction when disabled or readOnly and shows error border on aria-invalid", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <RpeSelector
        aria-label="RPE"
        value={4}
        disabled
        aria-invalid
        onChange={onChange}
      />,
    );

    const group = screen.getByRole("radiogroup", { name: "RPE" });
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(group).toHaveClass("border-rpe-max");

    const rpe6 = screen.getByRole("radio", { name: /RPE 6\b/i });
    expect(rpe6).toBeDisabled();
    fireEvent.click(rpe6);
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <RpeSelector
        aria-label="RPE"
        value={4}
        readOnly
        onChange={onChange}
      />,
    );
    const rpe7 = screen.getByRole("radio", { name: /RPE 7\b/i });
    expect(rpe7).not.toBeDisabled();
    fireEvent.click(rpe7);
    fireEvent.keyDown(rpe7, { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
  });
});
