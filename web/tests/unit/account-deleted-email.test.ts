// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAccountDeletedEmail } from "@/lib/gdpr/account-deleted-email";
import { sendAccountDeletedEmail } from "@/lib/gdpr/delete-account";

// delete-account.ts imports prisma at module evaluation; avoid touching DB in this pure unit file
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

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

describe("sendAccountDeletedEmail (#446)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("envía el email de confirmación al destinatario indicado sin avisos", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = vi.fn().mockResolvedValue(undefined);

    await sendAccountDeletedEmail("delete-account-1@example.test", () => ({ send }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      to: "delete-account-1@example.test",
      subject: "Tu cuenta de StrideSync ha sido eliminada",
      text: expect.stringMatching(/borrado de forma permanente/i),
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("si el envío SMTP falla, no lanza excepción y el aviso no incluye el email ni detalles técnicos", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const send = vi.fn().mockRejectedValue(new Error("ECONNREFUSED for delete-account-1@example.test"));

    await expect(sendAccountDeletedEmail("delete-account-1@example.test", () => ({ send }))).resolves.toBeUndefined();

    expect(send).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Account deleted, but confirmation email failed (Error)");
  });

  it("si falla la configuración del mailer, no lanza excepción y registra aviso sin PII", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const createMailer = vi.fn(() => {
      throw new Error("SMTP_HOST, SMTP_PORT and MAIL_FROM must be set to send email");
    });

    await expect(sendAccountDeletedEmail("delete-account-1@example.test", createMailer)).resolves.toBeUndefined();

    expect(createMailer).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Account deleted, but confirmation email failed (Error)");
  });
});
