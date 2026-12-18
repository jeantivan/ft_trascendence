// Writes an avatar to the uploads volume (#23), with a fresh UUID as its name
// (see saveUpload).

import type { ImageCheck } from "@/lib/uploads/check-image";
import { saveUpload } from "@/lib/uploads/save-upload";

// The extension of an accepted image: "png" | "jpg" | "webp". The upload route only
// passes "webp" since #223 (it stores the re-encoded image, never the original).
type ImageExtension = Extract<ImageCheck, { ok: true }>["extension"];

// Returns the path relative to uploadsDir (what Avatar.path stores), e.g. avatars/<uuid>.webp
export async function saveAvatar(
  bytes: Uint8Array,
  extension: ImageExtension,
  uploadsDir: string,
): Promise<string> {
  return saveUpload(bytes, "avatars", extension, uploadsDir);
}
