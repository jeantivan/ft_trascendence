# Button

- **File:** `Button.tsx`
- **Purpose:** actions and links styled as a button (flexible `min-h-12` in `md`, compact `sm` for dense rows with 44px mobile touch target).
- **Props:** `variant`: `primary` (default), `ghost`, `destructive`. `size`: `md` (default, `min-h-12 px-4 py-2 sm:px-6`) or `sm` (`min-h-11 px-3 py-1.5 text-body-sm sm:min-h-9`). With `href` it is a `Link`; without `href`, a `<button type="button">` (pass `type="submit"` to submit forms). Accepts the rest of the `<button>` or `Link` props and `className`.
- **Example:** `<Button variant="ghost" size="sm" href="/events">View Events</Button>`
