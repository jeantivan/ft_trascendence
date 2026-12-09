# Textarea

- **File:** `Textarea.tsx`
- **Purpose:** multi-line text field styled like `Input`: at least 96px tall (`min-h-24`) and resizable only in height (`resize-y`).
- **Props:** accepts the `<textarea>` props (`id`, `name`, `value`, `defaultValue`, `onChange`, `maxLength`, `rows`, `required`, `disabled`...) and `className`. With `aria-invalid` (`true` or `"true"`) it shows a red border and focus (`rpe-max`); at rest, focus is `volt`. `disabled` dims it. The label (`<label htmlFor>`) lives outside the component.
- **Example:** `<label htmlFor="feedback">Feedback</label>` and `<Textarea id="feedback" name="body" maxLength={2000} aria-invalid={Boolean(error)} />`
