// Writes an uploaded file to the uploads volume: avatars (#23) and Club Resources
// (#415). The name is a fresh UUID, never the client's file name, so nobody can
// choose where the file lands (../../ etc.).

import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

// Returns the path relative to uploadsDir (what the row stores), e.g. avatars/<uuid>.webp
export async function saveUpload(
  bytes: Uint8Array,
  folder: "avatars" | "resources",
  extension: string,
  uploadsDir: string,
): Promise<string> {
  const relativePath = path.join(folder, `${randomUUID()}.${extension}`);
  const fullPath = path.join(uploadsDir, relativePath);
  await mkdir(path.join(uploadsDir, folder), { recursive: true });
  try {
    await writeFile(fullPath, bytes);
  } catch (error) {
    // A failed write (full disk...) can leave part of the file, and no row will ever
    // point at it. A failed unlink is only logged: the write error is the real
    // cause, and it is the one we rethrow. ENOENT is not logged: no file, nothing left.
    await unlink(fullPath).catch((cleanupError: NodeJS.ErrnoException) => {
      if (cleanupError.code !== "ENOENT") {
        console.error("Could not remove partial upload", relativePath, cleanupError);
      }
    });
    throw error;
  }
  return relativePath;
}
