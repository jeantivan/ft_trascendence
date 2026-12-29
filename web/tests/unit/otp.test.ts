import { randomInt } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyPassword } from "@/lib/auth/password";
import { issueOtp, OTP_MAX_ATTEMPTS, OTP_MAX_PER_HOUR, verifyOtp } from "@/lib/gdpr/otp";
import { InMemoryOtpRepository } from "../support/in-memory-otp-repository";

// Same behaviour as the real module, but now we can count the hash checks
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return { ...actual, verifyPassword: vi.fn(actual.verifyPassword) };
});

// Same behaviour as the real module, but a test can pin the digits of the next code
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomInt: vi.fn(actual.randomInt) };
});

const USER_ID = "11111111-1111-4111-8111-111111111111";

// For tests that need a code and are not about the cooldown
async function issueCode(...args: Parameters<typeof issueOtp>): Promise<string> {
  const result = await issueOtp(...args);
  if (!result.issued) throw new Error("issueOtp refused: cooldown");
  return result.code;
}

describe("verifyOtp", () => {
  let repo: InMemoryOtpRepository;

  beforeEach(() => {
    repo = new InMemoryOtpRepository();
    vi.mocked(verifyPassword).mockClear();
  });

  it("accepts a code with the right purpose", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);

    const result = await verifyOtp(USER_ID, "delete_account", code, repo);

    expect(result).toEqual({ success: true });
  });

  it("rejects a code issued for another purpose", async () => {
    const code = await issueCode(USER_ID, "export_data", repo);

    const result = await verifyOtp(USER_ID, "delete_account", code, repo);
    const record = await repo.findLatest(USER_ID, "export_data");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(0);
    expect(record?.consumedAt).toBeNull();
  });

  it("rejects a code after 10 minutes", async () => {
    const issuedAt = new Date("2026-10-30T12:00:00Z");
    const code = await issueCode(USER_ID, "delete_account", repo, issuedAt);

    const tenMinutesAndOneSecond = new Date(issuedAt.getTime() + 10 * 60 * 1000 + 1000);
    const result = await verifyOtp(USER_ID, "delete_account", code, repo, tenMinutesAndOneSecond);
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(0);
    expect(record?.consumedAt).toBeNull();
  });

  it("rejects an already used code", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);

    const first = await verifyOtp(USER_ID, "delete_account", code, repo);
    const afterFirst = await repo.findLatest(USER_ID, "delete_account");
    const firstConsumedAt = afterFirst?.consumedAt?.getTime();
    const second = await verifyOtp(USER_ID, "delete_account", code, repo);
    const afterSecond = await repo.findLatest(USER_ID, "delete_account");

    expect(first).toEqual({ success: true });
    expect(firstConsumedAt).toBeDefined();
    expect(second).toEqual({ success: false, reason: "invalid" });
    expect(afterSecond?.consumedAt?.getTime()).toBe(firstConsumedAt);
    expect(afterSecond?.attempts).toBe(1);
  });

  it("rejects a valid code if the repository fails to consume it", async () => {
    // Simula la carrera: otra petición consumió el código entre la lectura y el consumo
    class LostRaceRepository extends InMemoryOtpRepository {
      async consumeIfUnused(): Promise<boolean> {
        return false;
      }
    }
    const racedRepo = new LostRaceRepository();
    const code = await issueCode(USER_ID, "delete_account", racedRepo);

    const result = await verifyOtp(USER_ID, "delete_account", code, racedRepo);
    const record = await racedRepo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(1);
    expect(record?.consumedAt).toBeNull();
  });

  it("rejects the right code after five failed attempts", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);
    const wrongCode = code === "000000" ? "000001" : "000000";

    for (let i = 0; i < 5; i++) {
      const result = await verifyOtp(USER_ID, "delete_account", wrongCode, repo);
      expect(result).toEqual({ success: false, reason: "invalid" });
    }
    const result = await verifyOtp(USER_ID, "delete_account", code, repo);
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(5);
    expect(record?.consumedAt).toBeNull();
  });

  it("accepts the right code after four failed attempts", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);
    const wrongCode = code === "000000" ? "000001" : "000000";

    for (let i = 0; i < 4; i++) {
      await verifyOtp(USER_ID, "delete_account", wrongCode, repo);
    }
    const result = await verifyOtp(USER_ID, "delete_account", code, repo);

    expect(result).toEqual({ success: true });
  });

  it("stops counting attempts once the code is locked", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);
    const wrongCode = code === "000000" ? "000001" : "000000";

    for (let i = 0; i < 7; i++) {
      const result = await verifyOtp(USER_ID, "delete_account", wrongCode, repo);
      expect(result).toEqual({ success: false, reason: "invalid" });
    }
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(record).not.toBeNull();
    expect(record?.attempts).toBe(5);
  });

  it("does not count failed attempts on an expired code", async () => {
    const issuedAt = new Date("2026-10-30T12:00:00Z");
    const code = await issueCode(USER_ID, "delete_account", repo, issuedAt);
    const wrongCode = code === "000000" ? "000001" : "000000";

    const expiresAt = new Date(issuedAt.getTime() + 10 * 60 * 1000);
    const result = await verifyOtp(USER_ID, "delete_account", wrongCode, repo, expiresAt);
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(0);
    expect(record?.consumedAt).toBeNull();
  });

  it("does not count failed attempts on an already consumed code", async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);
    const wrongCode = code === "000000" ? "000001" : "000000";

    await verifyOtp(USER_ID, "delete_account", code, repo);
    const afterConsume = await repo.findLatest(USER_ID, "delete_account");
    const consumedAt = afterConsume?.consumedAt?.getTime();
    const result = await verifyOtp(USER_ID, "delete_account", wrongCode, repo);
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(consumedAt).toBeDefined();
    expect(record?.consumedAt?.getTime()).toBe(consumedAt);
    expect(record?.attempts).toBe(1);
  });

  it("accepts a code one millisecond before expiration", async () => {
    const issuedAt = new Date("2026-10-30T12:00:00Z");
    const code = await issueCode(USER_ID, "delete_account", repo, issuedAt);

    const justBefore = new Date(issuedAt.getTime() + 10 * 60 * 1000 - 1);
    const result = await verifyOtp(USER_ID, "delete_account", code, repo, justBefore);

    expect(result).toEqual({ success: true });
  });

  it("rejects a code at the exact expiration timestamp", async () => {
    const issuedAt = new Date("2026-10-30T12:00:00Z");
    const code = await issueCode(USER_ID, "delete_account", repo, issuedAt);

    const expiresAt = new Date(issuedAt.getTime() + 10 * 60 * 1000);
    const result = await verifyOtp(USER_ID, "delete_account", code, repo, expiresAt);
    const record = await repo.findLatest(USER_ID, "delete_account");

    expect(result).toEqual({ success: false, reason: "invalid" });
    expect(record?.attempts).toBe(0);
    expect(record?.consumedAt).toBeNull();
  });

  // 20 real hash checks at once: with other test files running in parallel the 5 s default is too tight
  it("checks at most five attempts even under concurrency", { timeout: 30_000 }, async () => {
    const code = await issueCode(USER_ID, "delete_account", repo);
    const wrongCode = code === "000000" ? "000001" : "000000";
    const { codeHash } = (await repo.findLatest(USER_ID, "delete_account"))!;

    // All 20 start before any of them has finished its hash check
    await Promise.all(
      Array.from({ length: 20 }, () => verifyOtp(USER_ID, "delete_account", wrongCode, repo)),
    );

    // Rejected requests also hash (against a dummy hash), so count only the real one
    const realChecks = vi.mocked(verifyPassword).mock.calls.filter(([, hash]) => hash === codeHash);
    expect(realChecks).toHaveLength(OTP_MAX_ATTEMPTS);
  });

  describe("uniform rejection cost", () => {
    // Every rejection must pay for one hash check, so the response time does not
    // tell whether a usable code exists
    async function hashChecksDuring(action: () => Promise<unknown>): Promise<number> {
      vi.mocked(verifyPassword).mockClear();
      await action();
      return vi.mocked(verifyPassword).mock.calls.length;
    }

    it("when the user has no code", async () => {
      const checks = await hashChecksDuring(() => verifyOtp(USER_ID, "delete_account", "123456", repo));

      expect(checks).toBe(1);
    });

    it("when the code has expired", async () => {
      const issuedAt = new Date("2026-10-30T12:00:00Z");
      const code = await issueCode(USER_ID, "delete_account", repo, issuedAt);
      const expiredAt = new Date(issuedAt.getTime() + 10 * 60 * 1000);

      const checks = await hashChecksDuring(() => verifyOtp(USER_ID, "delete_account", code, repo, expiredAt));

      expect(checks).toBe(1);
    });

    it("when the code was already used", async () => {
      const code = await issueCode(USER_ID, "delete_account", repo);
      await verifyOtp(USER_ID, "delete_account", code, repo);

      const checks = await hashChecksDuring(() => verifyOtp(USER_ID, "delete_account", code, repo));

      expect(checks).toBe(1);
    });

    it("when the code is locked by attempts", async () => {
      const code = await issueCode(USER_ID, "delete_account", repo);
      const wrongCode = code === "000000" ? "000001" : "000000";
      for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
        await verifyOtp(USER_ID, "delete_account", wrongCode, repo);
      }

      const checks = await hashChecksDuring(() => verifyOtp(USER_ID, "delete_account", code, repo));

      expect(checks).toBe(1);
    });
  });
});

describe("issueOtp: cooldown between issuances", () => {
  const issuedAt = new Date("2026-11-01T12:00:00Z");
  const after = (seconds: number) => new Date(issuedAt.getTime() + seconds * 1000);
  let repo: InMemoryOtpRepository;

  beforeEach(() => {
    repo = new InMemoryOtpRepository();
  });

  it("rejects issuing another code before 60 s and reports remaining wait time", async () => {
    const first = await issueOtp(USER_ID, "delete_account", repo, issuedAt);
    const second = await issueOtp(USER_ID, "delete_account", repo, after(59));

    expect(first).toMatchObject({ issued: true });
    expect(second).toEqual({ issued: false, retryAfterSeconds: 1 });
  });

  it("issues another code after 60 s", async () => {
    await issueOtp(USER_ID, "delete_account", repo, issuedAt);

    const second = await issueOtp(USER_ID, "delete_account", repo, after(60));

    expect(second).toMatchObject({ issued: true });
  });

  it("after issuing a second code, the first is rejected and the new one stays valid", async () => {
    // Two known, different codes: this tests which one verifyOtp accepts, not the generator
    vi.mocked(randomInt).mockImplementationOnce(() => 111111).mockImplementationOnce(() => 222222);
    const first = await issueCode(USER_ID, "delete_account", repo, issuedAt);
    const second = await issueCode(USER_ID, "delete_account", repo, after(60));
    expect([first, second]).toEqual(["111111", "222222"]);

    // verifyOtp uses the latest code: the first one no longer matches
    expect(await verifyOtp(USER_ID, "delete_account", first, repo, after(61))).toEqual({
      success: false,
      reason: "invalid",
    });
    expect(await verifyOtp(USER_ID, "delete_account", second, repo, after(61))).toEqual({ success: true });
  });

  it("does not mix purposes or users", async () => {
    await issueOtp(USER_ID, "delete_account", repo, issuedAt);

    const otherPurpose = await issueOtp(USER_ID, "export_data", repo, after(1));
    const otherUser = await issueOtp("22222222-2222-4222-8222-222222222222", "delete_account", repo, after(1));

    expect(otherPurpose).toMatchObject({ issued: true });
    expect(otherUser).toMatchObject({ issued: true });
  });

  it("rejects the eleventh code within the same hour and reports wait time until the first expires", async () => {
    for (let i = 0; i < OTP_MAX_PER_HOUR; i++) {
      expect(await issueOtp(USER_ID, "delete_account", repo, after(i * 60))).toMatchObject({ issued: true });
    }

    // 10 minutos tras el primero (60 s tras el décimo): el cooldown de 60 s ya pasó, pero quedan 50 min de ventana
    const eleventh = await issueOtp(USER_ID, "delete_account", repo, after(10 * 60));

    expect(eleventh).toEqual({ issued: false, retryAfterSeconds: 50 * 60 });
  });

  it("issues again exactly one hour after the first of the ten codes", async () => {
    for (let i = 0; i < OTP_MAX_PER_HOUR; i++) {
      await issueOtp(USER_ID, "delete_account", repo, after(i * 60));
    }

    expect(await issueOtp(USER_ID, "delete_account", repo, after(3599))).toEqual({
      issued: false,
      retryAfterSeconds: 1,
    });
    expect(await issueOtp(USER_ID, "delete_account", repo, after(3600))).toMatchObject({ issued: true });
  });

  it("hourly cap does not mix purposes or users", async () => {
    for (let i = 0; i < OTP_MAX_PER_HOUR; i++) {
      await issueOtp(USER_ID, "delete_account", repo, after(i * 60));
    }

    const otherPurpose = await issueOtp(USER_ID, "export_data", repo, after(10 * 60));
    const otherUser = await issueOtp("22222222-2222-4222-8222-222222222222", "delete_account", repo, after(10 * 60));

    expect(otherPurpose).toMatchObject({ issued: true });
    expect(otherUser).toMatchObject({ issued: true });
  });
});
