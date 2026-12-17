// Demo Club Resource (#415): one PDF in the club, so the list has something to show.
// Safe to run twice: the file is written only if it is missing, and the row is an upsert
// with update: {}. File first, row second, as in the app: never a row without its file.
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { UPLOADS_DIR } from "../../src/lib/uploads/uploads-dir";
import { DEMO_CLUB_RESOURCE_ID } from "./ids";

// One A4 page of text, written by hand: not worth a PDF library. A PDF is a list of
// numbered objects and, at the end, a table (xref) with the byte where each one starts.
// No parentheses in the lines: they delimit the text in a PDF.
function buildPdf(lines: string[]): Buffer {
  const text = `BT /F1 14 Tf 24 TL 72 770 Td\n${lines.map((line) => `(${line}) Tj T*`).join("\n")}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];

  let pdf = "%PDF-1.4\n";
  let table = "0000000000 65535 f \n";
  objects.forEach((object, index) => {
    table += `${String(pdf.length).padStart(10, "0")} 00000 n \n`;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const tableStart = pdf.length;
  const size = objects.length + 1;
  pdf += `xref\n0 ${size}\n${table}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${tableStart}\n%%EOF\n`;
  // latin1: one byte per character, accents included, so .length above counts bytes
  return Buffer.from(pdf, "latin1");
}

// Returns how many resources there are, for the seed's counts line
export async function seedClubResources(
  db: PrismaClient,
  orgId: string,
  uploadsDir: string = UPLOADS_DIR,
): Promise<number> {
  const bytes = buildPdf([
    "Guía de calentamiento",
    "",
    "1. Trote suave: 10 minutos.",
    "2. Movilidad de tobillos y caderas: 5 minutos.",
    "3. Técnica de carrera: 3 ejercicios de 40 metros.",
    "4. Progresivos: 4 de 80 metros.",
    "",
    "Recurso de ejemplo de StrideSync.",
  ]);
  const relativePath = `resources/${DEMO_CLUB_RESOURCE_ID}.pdf`;
  const diskPath = path.join(uploadsDir, relativePath);

  const exists = await access(diskPath).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await mkdir(path.dirname(diskPath), { recursive: true });
    await writeFile(diskPath, bytes);
  }

  await db.clubResource.upsert({
    where: { id: DEMO_CLUB_RESOURCE_ID },
    update: {},
    create: {
      id: DEMO_CLUB_RESOURCE_ID,
      orgId,
      name: "Guía de calentamiento.pdf",
      sizeBytes: bytes.length,
      path: relativePath,
    },
  });
  return 1;
}
