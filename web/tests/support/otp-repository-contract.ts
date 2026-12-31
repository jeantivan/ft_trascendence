import { describe, expect, it } from "vitest";
import { OTP_MAX_ATTEMPTS, type OtpRepository } from "@/lib/gdpr/otp";

// Exported so a real database can create these users (email_otp_codes has a foreign key)
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER_ID ="22222222-2222-4222-8222-222222222222";
const UNKNOWN_ID = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-10-31T12:00:00Z");
const IN_TEN_MINUTES = new Date(NOW.getTime() + 10 * 60 * 1000);

// Rules every OtpRepository must follow. Run it against each implementation
// (in memory today, Prisma later) so both behave the same.
export function runOtpRepositoryContract(name: string, createRepo: () => OtpRepository) {
  describe(`OtpRepository contract: ${name}`, () => {
    async function createCode(repo: OtpRepository) {
      return repo.create({
        userId: USER_ID,
        purpose: "delete_account",
        codeHash: "irrelevant-hash",
        createdAt: NOW,
        expiresAt: IN_TEN_MINUTES,
        consumedAt: null,
      });
    }

    it("reserveAttempt reserves five attempts and rejects the sixth", async () => {
      const repo = createRepo();
      const { id } = await createCode(repo);

      for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
        expect(await repo.reserveAttempt(id, NOW)).toBe(true);
      }
      const sixth = await repo.reserveAttempt(id, NOW);
      const record = await repo.findLatest(USER_ID, "delete_account");

      expect(sixth).toBe(false);
      expect(record?.attempts).toBe(OTP_MAX_ATTEMPTS);
    });

    it("reserveAttempt does not reserve on a consumed code", async () => {
      const repo = createRepo();
      const { id } = await createCode(repo);
      expect(await repo.consumeIfUnused(id, NOW)).toBe(true);

      const counted = await repo.reserveAttempt(id, NOW);
      const record = await repo.findLatest(USER_ID, "delete_account");

      expect(counted).toBe(false);
      expect(record?.attempts).toBe(0);
      expect(record?.consumedAt?.getTime()).toBe(NOW.getTime());
    });

    it("consumeIfUnused rejects a code exactly at expiresAt", async () => {
      const repo = createRepo();
      const { id } = await createCode(repo);

      const consumed = await repo.consumeIfUnused(id, IN_TEN_MINUTES);
      const record = await repo.findLatest(USER_ID, "delete_account");

      expect(consumed).toBe(false);
      expect(record).not.toBeNull();
      expect(record?.attempts).toBe(0);
      expect(record?.consumedAt).toBeNull();
    });

    it("reserveAttempt does not reserve exactly at expiresAt", async () => {
      const repo = createRepo();
      const { id } = await createCode(repo);

      const counted = await repo.reserveAttempt(id, IN_TEN_MINUTES);
      const record = await repo.findLatest(USER_ID, "delete_account");

      expect(counted).toBe(false);
      expect(record?.attempts).toBe(0);
      expect(record?.consumedAt).toBeNull();
    });

    it("reserveAttempt does not reserve more than five attempts concurrently", async () => {
      const repo = createRepo();
      const { id } = await createCode(repo);

      const results = await Promise.all(
        Array.from({ length: 20 }, () => repo.reserveAttempt(id, NOW)),
      );
      const record = await repo.findLatest(USER_ID, "delete_account");

      expect(results.filter(Boolean)).toHaveLength(OTP_MAX_ATTEMPTS);
      expect(record?.attempts).toBe(OTP_MAX_ATTEMPTS);
    });

    it("findLatest returns the code with the most recent createdAt, not the last inserted", async () => {
      const repo = createRepo();
      const newer = await repo.create({
        userId: USER_ID,
        purpose: "delete_account",
        codeHash: "newer-hash",
        createdAt: NOW,
        expiresAt: IN_TEN_MINUTES,
        consumedAt: null,
      });
      await repo.create({
        userId: USER_ID,
        purpose: "delete_account",
        codeHash: "older-hash",
        createdAt: new Date(NOW.getTime() - 60 * 1000),
        expiresAt: IN_TEN_MINUTES,
        consumedAt: null,
      });

      const latest = await repo.findLatest(USER_ID, "delete_account");

      expect(latest?.id).toBe(newer.id);
    });

    it("findLatest breaks ties by higher id when createdAt is identical", async () => {
      const repo = createRepo();
      // ids are random, so use several codes: the tie must not depend on insertion order
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) {
        const { id } = await createCode(repo);
        ids.push(id);
      }

      const latest = await repo.findLatest(USER_ID, "delete_account");

      expect(latest?.id).toBe([...ids].sort().at(-1));
    });

    it("create and findLatest return copies: later mutation does not alter previously read data", async () => {
      const repo = createRepo();
      const created = await createCode(repo);
      const read = await repo.findLatest(USER_ID, "delete_account");

      await repo.reserveAttempt(created.id, NOW);

      expect(created.attempts).toBe(0);
      expect(read?.attempts).toBe(0);
    });

    it("mutating a returned record does not change stored data", async () => {
      const repo = createRepo();
      const created = await createCode(repo);

      created.attempts = 99;
      const read = await repo.findLatest(USER_ID, "delete_account");

      expect(read?.attempts).toBe(0);
    });

    it("findLatest returns null if the user has no code", async () => {
      const repo = createRepo();

      expect(await repo.findLatest(USER_ID, "delete_account")).toBeNull();
    });

    it("findLatest does not mix purposes: each returns its own code", async () => {
      const repo = createRepo();
      const forDelete = await createCode(repo);
      const forExport = await repo.create({
        userId: USER_ID,
        purpose: "export_data",
        codeHash: "irrelevant-hash",
        createdAt: new Date(NOW.getTime() + 1000),
        expiresAt: IN_TEN_MINUTES,
        consumedAt: null,
      });

      expect((await repo.findLatest(USER_ID, "delete_account"))?.id).toBe(forDelete.id);
      expect((await repo.findLatest(USER_ID, "export_data"))?.id).toBe(forExport.id);
    });

    it("findLatest does not return another user's code", async () => {
      const repo = createRepo();
      await createCode(repo);

      expect(await repo.findLatest(OTHER_USER_ID, "delete_account")).toBeNull();
    });

    it("reserveAttempt and consumeIfUnused return false for an unknown id", async () => {
      const repo = createRepo();
      await createCode(repo);

      expect(await repo.reserveAttempt(UNKNOWN_ID, NOW)).toBe(false);
      expect(await repo.consumeIfUnused(UNKNOWN_ID, NOW)).toBe(false);
    });

    describe("consumeIfUnusedFor", () => {
      it("consumes the code once and rejects reusing it", async () => {
        const repo = createRepo();
        const { id } = await createCode(repo);

        expect(await repo.consumeIfUnusedFor(id, USER_ID, "delete_account", NOW)).toBe(true);
        expect(await repo.consumeIfUnusedFor(id, USER_ID, "delete_account", NOW)).toBe(false);

        const record = await repo.findLatest(USER_ID, "delete_account");
        expect(record?.consumedAt?.getTime()).toBe(NOW.getTime());
      });

      it("rejects another user's code and leaves it unconsumed", async () => {
        const repo = createRepo();
        const { id } = await createCode(repo);

        expect(await repo.consumeIfUnusedFor(id, OTHER_USER_ID, "delete_account", NOW)).toBe(false);

        expect((await repo.findLatest(USER_ID, "delete_account"))?.consumedAt).toBeNull();
      });

      it("rejects another purpose and leaves it unconsumed", async () => {
        const repo = createRepo();
        const { id } = await createCode(repo);

        expect(await repo.consumeIfUnusedFor(id, USER_ID, "export_data", NOW)).toBe(false);

        expect((await repo.findLatest(USER_ID, "delete_account"))?.consumedAt).toBeNull();
      });

      it("rejects a code exactly at expiresAt and leaves it unconsumed", async () => {
        const repo = createRepo();
        const { id } = await createCode(repo);

        expect(await repo.consumeIfUnusedFor(id, USER_ID, "delete_account", IN_TEN_MINUTES)).toBe(false);

        expect((await repo.findLatest(USER_ID, "delete_account"))?.consumedAt).toBeNull();
      });

      it("returns false for an unknown id", async () => {
        const repo = createRepo();
        await createCode(repo);

        expect(await repo.consumeIfUnusedFor(UNKNOWN_ID, USER_ID, "delete_account", NOW)).toBe(false);
      });
    });

    describe("findCreatedSince", () => {
      it("returns only codes created after since for the same user and purpose, oldest to newest", async () => {
        const repo = createRepo();
        const atCutoff = await createCode(repo);
        const newer1 = await repo.create({
          userId: USER_ID,
          purpose: "delete_account",
          codeHash: "hash-1",
          createdAt: new Date(NOW.getTime() + 1_000),
          expiresAt: IN_TEN_MINUTES,
          consumedAt: null,
        });
        const newer2 = await repo.create({
          userId: USER_ID,
          purpose: "delete_account",
          codeHash: "hash-2",
          createdAt: new Date(NOW.getTime() + 2_000),
          expiresAt: IN_TEN_MINUTES,
          consumedAt: null,
        });
        await repo.create({
          userId: USER_ID,
          purpose: "export_data",
          codeHash: "other-purpose",
          createdAt: new Date(NOW.getTime() + 1_500),
          expiresAt: IN_TEN_MINUTES,
          consumedAt: null,
        });
        await repo.create({
          userId: OTHER_USER_ID,
          purpose: "delete_account",
          codeHash: "other-user",
          createdAt: new Date(NOW.getTime() + 1_500),
          expiresAt: IN_TEN_MINUTES,
          consumedAt: null,
        });

        const found = await repo.findCreatedSince(USER_ID, "delete_account", atCutoff.createdAt);

        expect(found.map((r) => r.id)).toEqual([newer1.id, newer2.id]);
      });
    });
  });
}
