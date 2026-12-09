# RpeSelector

- **File:** `RpeSelector.tsx` (client component)
- **Purpose:** 10-step segmented selector (`role="radiogroup"`) for Rating of Perceived Exertion (`RPE 1-10`), aligned with `RpeBadge` tiers (`rpe-low`, `rpe-moderate`, `rpe-hard`, `rpe-max`).
- **Props:**
  - `value` (controlled) or `defaultValue` (uncontrolled, `null` by default), `onChange?: (value: RpeValue | null) => void`.
  - `name?: string`: optional hidden `<input>` for form submissions (disabled when `value === null`).
  - `clearable?: boolean` (`true` by default): clicking the active segment or pressing `Backspace`/`Delete` clears selection to `null`.
  - `showTierLabel?: boolean` (`true` by default): renders the 4-tier effort legend (`1–3 Suave`, `4–6 Moderado`, `7–8 Duro`, `9–10 Extenuante`).
  - `disabled`, `readOnly`, `aria-invalid`, `aria-label`, `aria-labelledby`, `aria-describedby`, `id`, `className`.
- **Behaviour:** fills segments `1..N` cumulatively by tier, supports `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`, `Home`/`End`, and number keys `1`–`9` / `0` (for `10`), with 48px minimum touch targets (`min-h-12`).
- **Health data:** RPE is health data. This component is purely visual and never logs or triggers side effects.
- **Example:**

  ```tsx
  <RpeSelector
    aria-label="Esfuerzo percibido (RPE)"
    value={rpe}
    onChange={setRpe}
  />
  ```
