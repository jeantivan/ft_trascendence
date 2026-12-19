import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { deleteAvatarFiles } from "./delete-avatar-files";

// An upload writes its file before its row (POST /api/upload, POST
// /api/orgs/<orgId>/resources), so a recent file with no row may be an upload in
// progress. Only older files are orphans.
// Paths are never reused (a new UUID per file): an older file with no row never gets one
const MARGIN_MS = 10 * 60 * 1000;

export interface SweptFolder {
  folder: "avatars" | "resources";
  // What its files are, for the log: "Orphan <label> sweep: ..."
  label: string;
  // Every row that points to a file of the folder. Called after listing the folder
  findRows: () => Promise<{ path: string }[]>;
}

// Deletes the files of a folder of the uploads volume that no row points to and that are
// more than MARGIN_MS old (#254, #415). It never deletes a row, so it never leaves a row
// without its file. Returns how many orphans are gone after it (a file someone else
// deleted in the meantime counts too: deleteAvatarFile takes "already gone" as deleted).
// Known limit: one app process. Two processes sweeping at once do not coordinate
// (one instance, #238), as in cleanupInterruptedExports
export async function sweepOrphanFiles(
  { folder, label, findRows }: SweptFolder,
  uploadsDir: string,
  now: Date,
): Promise<number> {
  // Disk first, then the database: with no folder the database is not even asked
  let entries: Dirent[];
  try {
    entries = await readdir(path.join(uploadsDir, folder), { withFileTypes: true });
  } catch (error) {
    // saveUpload creates the folder with the first upload: none yet, nothing to sweep.
    // Any other error (EACCES...) is real: runJobs logs it as it is, like the audit_log
    // purge's. Its message carries the path of the folder: it comes from UPLOADS_DIR
    // (configuration, the same for everyone), not from any user's file, and it is what
    // tells whoever reads the log which folder lacks permissions
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }

  // A file that cannot be read or deleted does not stop the others: it stays for the
  // next run. Never rethrown: the error carries the path, and runJobs would log it
  let failed = 0;
  const oldFiles: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    // Same form as the path of the row: relative to uploadsDir
    const relativePath = path.join(folder, entry.name);
    let modified: Date;
    try {
      modified = (await stat(path.join(uploadsDir, relativePath))).mtime;
    } catch (error) {
      // Gone since readdir (someone deleted it meanwhile): nothing to do
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") failed++;
      continue;
    }
    if (now.getTime() - modified.getTime() > MARGIN_MS) oldFiles.push(relativePath);
  }

  // Every row: path has no index, and almost every file in the folder has a row
  const rows = await findRows();
  const pointed = new Set(rows.map((row) => row.path));
  const orphans = oldFiles.filter((relativePath) => !pointed.has(relativePath));

  // Keeps going when one fails and returns how many it could not delete. Despite its
  // name, it takes any path inside uploadsDir
  const notDeleted = await deleteAvatarFiles(orphans, uploadsDir);
  failed += notDeleted;
  // Only the count. runJobs logs the deleted ones. A failed stat counts too, even for a
  // file with a row (its date is read before the rows): hence "checked or removed"
  if (failed > 0) console.warn(`Orphan ${label} sweep: ${failed} file(s) could not be checked or removed`);
  return orphans.length - notDeleted;
}
