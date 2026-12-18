// Decides whether uploaded bytes are a PDF we accept as a Club Resource (#415).
// Like checkImage, the type comes ONLY from the first bytes: the client's Content-Type
// and file name can say anything.

// 8 MiB, like MAX_IMAGE_BYTES and for the same reason: NGINX and the Next.js proxy cut
// a body at 10 MiB, and the route's Content-Length check (this limit + the multipart
// margin) must stay under that (see check-image.ts).
export const MAX_PDF_BYTES = 8 * 1024 * 1024;

// Characters of the file name, as the browser sends it. Like the size, the route
// enforces it and the upload form says it before sending.
export const MAX_PDF_NAME_LENGTH = 200;

// "%PDF-": every PDF starts with these 5 bytes, at byte 0
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];

export type PdfCheck = { ok: true } | { ok: false; reason: "too_large" | "not_pdf" };

function startsWithPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_SIGNATURE.length) {
    return false;
  }
  for (let i = 0; i < PDF_SIGNATURE.length; i++) {
    if (bytes[i] !== PDF_SIGNATURE[i]) {
      return false;
    }
  }
  return true;
}

export function checkPdf(bytes: Uint8Array): PdfCheck {
  if (bytes.length > MAX_PDF_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  if (!startsWithPdfSignature(bytes)) {
    return { ok: false, reason: "not_pdf" };
  }
  return { ok: true };
}
