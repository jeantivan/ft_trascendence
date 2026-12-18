import { deleteUploadedFile } from "./delete-uploaded-file";

// Deletes the avatar and export files of a deleted account (#34) and the orphans of the daily
// sweeps, avatars (#254) and club resources (#415). relativePaths are relative to
// uploadsDir, as in the database (e.g. avatars/<uuid>.webp, resources/<uuid>.pdf).
//
// Returns how many files could NOT be deleted (0 = clean). Never throws and never
// logs, so no path or raw error leaks here: the caller decides what to log.
// Path validation and "already gone is clean" are deleteUploadedFile's job.
export async function deleteUploadedFiles(relativePaths: string[], uploadsDir: string): Promise<number> {
  let failed = 0;
  for (const relativePath of relativePaths) {
    try {
      await deleteUploadedFile(relativePath, uploadsDir);
    } catch {
      failed++;
    }
  }
  return failed;
}
