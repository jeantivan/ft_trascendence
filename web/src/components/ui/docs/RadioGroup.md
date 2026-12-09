# RadioGroup

- **File:** `RadioGroup.tsx` (client component)
- **Purpose:** accessible single-choice radio group built on native `<input type="radio">` controls, with standard list or selectable card layout.
- **Props:**
  - `options`: array of `{ value, label, description?, disabled?, icon? }`.
  - `value` (controlled) or `defaultValue` (uncontrolled), `onValueChange?: (value: string) => void`, `name?: string`.
  - `variant`: `"default"` (radio list) or `"card"` (Kinetic Obsidian selectable cards with `volt` highlight).
  - `orientation`: `"vertical"` (default) or `"horizontal"`.
  - `disabled`, `aria-invalid`, `aria-label`, `aria-labelledby`, `aria-describedby`, `id`, `className`.
- **Behaviour:** supports native keyboard arrow navigation and `<form>` submission, respects `prefers-reduced-motion`, and links descriptions via `aria-describedby`.
- **Example:**

  ```tsx
  <RadioGroup
    aria-label="Estado de finalización"
    variant="card"
    orientation="horizontal"
    value={status}
    onValueChange={setStatus}
    options={[
      { value: "completed", label: "Completada", icon: "check" },
      { value: "incomplete", label: "No completada", icon: "warning" },
    ]}
  />
  ```
