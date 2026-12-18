import { describe, expect, it } from "vitest";
import { checkPdf } from "@/lib/club-resources/check-pdf";

// Written here, not imported, so changing the limit in the code breaks this test
const EIGHT_MB = 8 * 1024 * 1024;

// "%PDF-": every PDF starts with these 5 bytes
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// A file of `length` bytes that has `signature` at `offset`; the rest stays at 0
function fileWith(signature: number[], length: number, offset = 0): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(signature, offset);
  return bytes;
}

describe("checkPdf", () => {
  it("accepts a PDF", () => {
    expect(checkPdf(fileWith(PDF_SIGNATURE, 100))).toEqual({ ok: true });
  });

  it("rejects a PNG", () => {
    expect(checkPdf(fileWith(PNG_SIGNATURE, 100))).toEqual({ ok: false, reason: "not_pdf" });
  });

  it("rejects a PDF signature that does not start at byte 0", () => {
    expect(checkPdf(fileWith(PDF_SIGNATURE, 100, 1))).toEqual({ ok: false, reason: "not_pdf" });
  });

  it("rejects a file that ends inside the signature", () => {
    // "%PDF" without the "-": must not read past the end
    expect(checkPdf(new Uint8Array(PDF_SIGNATURE.slice(0, 4)))).toEqual({
      ok: false,
      reason: "not_pdf",
    });
  });

  it("accepts exactly 8 MB", () => {
    expect(checkPdf(fileWith(PDF_SIGNATURE, EIGHT_MB))).toEqual({ ok: true });
  });

  it("rejects one byte over 8 MB", () => {
    expect(checkPdf(fileWith(PDF_SIGNATURE, EIGHT_MB + 1))).toEqual({
      ok: false,
      reason: "too_large",
    });
  });
});
