/**
 * Normalizes a Next.js query parameter (`string | string[] | undefined`) to its
 * first non-empty trimmed string value.
 */
export function firstSearchParam(value?: string | string[]): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}
