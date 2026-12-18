// Prisma errors carry a `code`: P2002 (a unique index already has that value), P2025 (the
// row to update or delete does not exist)... Checked by its shape and not with instanceof,
// so the tests can throw a plain object with a code.
export function hasPrismaCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
