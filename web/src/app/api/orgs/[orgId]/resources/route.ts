// POST /api/orgs/<orgId>/resources: a Manager of the club uploads a PDF as a Club
// Resource (#415), as multipart form data with the PDF in the "file" field.

import { unlink } from "node:fs/promises";
import path from "node:path";
import { checkPdf, MAX_PDF_BYTES, MAX_PDF_NAME_LENGTH } from "@/lib/club-resources/check-pdf";
import { CLUB_RESOURCE_CREATED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";
import { prisma } from "@/lib/prisma";
import { readUploadedFile } from "@/lib/uploads/read-uploaded-file";
import { saveUpload } from "@/lib/uploads/save-upload";
import { UPLOADS_DIR } from "@/lib/uploads/uploads-dir";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ orgId: string }> },
): Promise<Response> {
  const { orgId } = await params;
  // Not a member → 404, a member who is not a Manager → 403
  const auth = await requireApiOrgRole(orgId, ORG_ROLES["clubResource.write"]);
  if (auth instanceof Response) {
    return auth;
  }

  const file = await readUploadedFile(request, MAX_PDF_BYTES);
  if (file instanceof Response) {
    return file;
  }
  // The name is only shown, never part of the path on disk. A browser always sends
  // one: an empty or blank name comes only from a hand-made request. trim() only to
  // check: the name is saved as it came.
  if (file.name.trim().length === 0 || file.name.length > MAX_PDF_NAME_LENGTH) {
    return Response.json({ error: "Invalid file name" }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkPdf(bytes);
  if (!check.ok) {
    if (check.reason === "too_large") {
      return Response.json({ error: "File too large" }, { status: 413 });
    }
    return Response.json({ error: "Only PDF files are accepted" }, { status: 415 });
  }

  // Saved as it arrived, unlike the avatar (#223, re-encoded to drop EXIF and GPS):
  // rewriting a PDF needs a PDF library, and the Manager chose to share it as it is.
  // Known limit: its metadata (author, software...) and anything harmful inside reach
  // whoever opens it; nothing scans it (Q21 of #415).
  //
  // Disk first, database second: if the database fails we only have a file nobody
  // points at, and we remove it. The other order could leave a row pointing at a
  // file that does not exist.
  const relativePath = await saveUpload(bytes, "resources", "pdf", UPLOADS_DIR);
  let resource;
  try {
    // The row and its notifications in one transaction: if one fails, nothing is kept.
    // Pinned to READ COMMITTED (Postgres' default), as the avatar upload
    resource = await prisma.$transaction(async (tx) => {
      const created = await tx.clubResource.create({
        data: { orgId, name: file.name, sizeBytes: bytes.length, path: relativePath },
      });
      // The whole club but the author, who already knows. Known limit (#238): a deadlock
      // or P2003 with an account deletion, see notifyClubMembers
      await notifyClubMembers(tx, notify, {
        orgId,
        roles: ["manager", "athlete"],
        excludeUserId: auth.user.id,
        type: CLUB_RESOURCE_CREATED,
        payload: { orgId, resourceId: created.id },
      });
      return created;
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    // Known limit (#238): the Admin's purge can delete the club in the same instant;
    // then the foreign key fails (P2003) and the Manager gets a 500. The same way out
    // for a notification that fails
    try {
      await unlink(path.join(UPLOADS_DIR, relativePath));
    } catch (cleanupError) {
      // Only an orphan file is left, which the daily sweep deletes: report it, but
      // keep the database error
      console.error("Could not remove orphan club resource", relativePath, cleanupError);
    }
    throw error;
  }

  // Never the path: the client reaches the file only through GET .../resources/<id>
  return Response.json(
    { id: resource.id, name: resource.name, sizeBytes: resource.sizeBytes, createdAt: resource.createdAt },
    { status: 201 },
  );
}
