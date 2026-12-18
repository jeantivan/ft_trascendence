import { unlink } from "node:fs/promises";
import path from "node:path";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { prisma } from "@/lib/prisma";
import { checkImage, MAX_IMAGE_BYTES } from "@/lib/uploads/check-image";
import { readUploadedFile } from "@/lib/uploads/read-uploaded-file";
import { reencodeAvatar } from "@/lib/uploads/reencode-avatar";
import { removeAvatar } from "@/lib/uploads/remove-avatar";
import { saveAvatar } from "@/lib/uploads/save-avatar";
import { UPLOADS_DIR } from "@/lib/uploads/uploads-dir";

// POST /api/upload: the signed-in user uploads their avatar (#23), as multipart
// form data with the image in the "file" field.
export async function POST(request: Request): Promise<Response> {
  const user = await requireApiAuth();
  if (user instanceof Response) {
    return user;
  }

  const file = await readUploadedFile(request, MAX_IMAGE_BYTES);
  if (file instanceof Response) {
    return file;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkImage(bytes);
  if (!check.ok) {
    if (check.reason === "too_large") {
      return Response.json({ error: "File too large" }, { status: 413 });
    }
    return Response.json({ error: "Unsupported image type" }, { status: 415 });
  }

  // Never the bytes that arrived: a new image, without EXIF, XMP or GPS (#223).
  // checkImage runs first, so sharp only ever sees PNG, JPEG or WebP.
  const avatar = await reencodeAvatar(bytes);
  if (!avatar.ok) {
    if (avatar.reason === "too_many_pixels") {
      // Not "File too large": the file can be tiny and still claim too many pixels
      return Response.json({ error: "Image too large" }, { status: 413 });
    }
    // Starts like an image but cannot be decoded: the same answer as checkImage's
    return Response.json({ error: "Unsupported image type" }, { status: 415 });
  }

  // Disk first, database second: if the database fails we only have a file nobody
  // points at, and we remove it. The other order could leave User.image pointing
  // at a file that does not exist.
  const relativePath = await saveAvatar(avatar.bytes, avatar.extension, UPLOADS_DIR);
  let saved: { avatarId: string; oldAvatars: { id: string; path: string }[] };
  try {
    // Pinned to READ COMMITTED (Postgres' default; the option at the end): each query
    // sees what was committed when it starts, which is how a waiting upload sees this one
    saved = await prisma.$transaction(async (tx) => {
      const record = await tx.avatar.create({
        data: { ownerId: user.id, mimeType: avatar.mimeType, sizeBytes: avatar.bytes.length, path: relativePath },
      });
      await tx.user.update({ where: { id: user.id }, data: { image: `/api/files/${record.id}` } });
      // One avatar per user (#23): every other one goes, not only older ones. The update
      // above locks the user's row until commit, so a parallel upload waits there and
      // then sees this avatar: the one that commits last keeps its own and User.image.
      // So an earlier upload may already have answered 201 with an id that is gone by
      // now: on purpose, the last upload wins, and User.image is what counts.
      const oldAvatars = await tx.avatar.findMany({
        where: { ownerId: user.id, id: { not: record.id } },
        select: { id: true, path: true },
      });
      // Usually there is none: skip the extra query while the user's row is locked
      if (oldAvatars.length > 0) {
        await tx.avatar.deleteMany({ where: { id: { in: oldAvatars.map((old) => old.id) } } });
      }
      return { avatarId: record.id, oldAvatars };
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    try {
      await unlink(path.join(UPLOADS_DIR, relativePath));
    } catch (cleanupError) {
      // Only an orphan file is left: report it, but keep the database error
      console.error("Could not remove orphan upload", relativePath, cleanupError);
    }
    throw error;
  }

  // Files only after the commit: a rollback brings the rows back, but the disk has no
  // rollback. Rows first, files second: a failure here only leaves a file nobody points
  // at, which the orphan avatar sweep (#254) deletes later.
  for (const old of saved.oldAvatars) {
    try {
      await unlink(path.join(UPLOADS_DIR, old.path));
    } catch (error) {
      // The new avatar is already in use: report the leftover, don't fail the upload.
      // With the path: the row is gone, so the id alone cannot find the file.
      // ENOENT is logged too: the row lock lets only one upload delete each old row,
      // so a missing file here means the disk had lost a file the database still had,
      // or (Known limit) the orphan sweep (#254) deleted it in the milliseconds between
      // the commit and this unlink.
      console.error("Could not delete old avatar file", old.id, old.path, error);
    }
  }

  return Response.json({ id: saved.avatarId, url: `/api/files/${saved.avatarId}` }, { status: 201 });
}

// DELETE /api/upload: the signed-in user removes their avatar (#130), returning
// to the default silhouette
export async function DELETE(): Promise<Response> {
  const user = await requireApiAuth();
  if (user instanceof Response) {
    return user;
  }

  await removeAvatar(user.id);
  return Response.json({ removed: true }, { status: 200 });
}
