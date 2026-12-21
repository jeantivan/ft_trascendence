// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildAccountDeletedEmail } from "@/lib/gdpr/account-deleted-email";

describe("buildAccountDeletedEmail", () => {
  it("confirms permanent deletion of the StrideSync account in Spanish", () => {
    const { subject, text } = buildAccountDeletedEmail();

    expect(subject).toBe("Tu cuenta de StrideSync ha sido eliminada");
    expect(text).toMatch(/StrideSync/);
    expect(text).toMatch(/permanente/i);
    expect(text).toMatch(/no se puede deshacer/i);
  });

  it("is plain text (no HTML) and contains no placeholders or personal data", () => {
    const { subject, text } = buildAccountDeletedEmail();
    const combined = `${subject}\n${text}`;

    expect(combined).not.toMatch(/<[a-z]+/i);
    expect(combined).not.toMatch(/\[[^\]]+\]/);
    expect(combined).not.toMatch(/@/);
  });
});
