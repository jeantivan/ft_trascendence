// GET /api/orgs/<orgId>/resources/<id>: a member of the club opens a Club Resource
// (#415) in the browser's PDF viewer.
// DELETE: the Manager deletes it for every member of the club.

import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { CLUB_RESOURCE_DELETED } from "@/lib/notifications/catalog";
import { notify } from "@/lib/notifications/notify";
import { notifyClubMembers } from "@/lib/notifications/notify-club-members";
import { idSchema } from "@/lib/org/schemas";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";
import { prisma } from "@/lib/prisma";
import { hasPrismaCode } from "@/lib/prisma-errors";
import { UPLOADS_DIR } from "@/lib/uploads/uploads-dir";

type Params = { params: Promise<{ orgId: string; id: string }> };

const NOT_FOUND = () => Response.json({ error: "Not Found" }, { status: 404 });

// The name goes in filename* (RFC 5987) as %XX of its UTF-8 bytes: a quote or a line
// break cannot cut the header. encodeURIComponent leaves ' ( ) * as they are, and
// filename* does not allow them
function encodeFilename(name: string): string {
  return encodeURIComponent(name)
    .replaceAll("'", "%27")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("*", "%2A");
}

export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { orgId, id } = await params;
  // Not a member → 404: every member, Manager or Athlete, sees every resource
  const auth = await requireApiOrgRole(orgId, ORG_ROLES["clubResource.read"]);
  if (auth instanceof Response) {
    return auth;
  }

  const resourceId = idSchema.safeParse(id);
  if (!resourceId.success) {
    return NOT_FOUND();
  }
  // With its club: the id of another club's resource is not found
  const resource = await prisma.clubResource.findFirst({
    where: { id: resourceId.data, orgId },
    select: { name: true, path: true },
  });
  if (resource === null) {
    return NOT_FOUND();
  }

  // Response only takes bytes backed by a plain ArrayBuffer, as readFile returns
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readFile(path.join(UPLOADS_DIR, resource.path));
  } catch (error) {
    // The row without its file is "not found"; any other disk error is a real failure
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return NOT_FOUND();
    }
    throw error;
  }

  // ?download=1 is the "Descargar" link: the browser saves the file instead of opening it
  const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";

  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      // The browser uses our Content-Type as is, never a guess from the bytes
      "X-Content-Type-Options": "nosniff",
      // Opened with no scripts and no access to the app's cookies. Tried in Chrome 159 and
      // Firefox 153: their viewers still show, save and print the PDF
      "Content-Security-Policy": "sandbox",
      // No cache, shared or the browser's, keeps a copy: whoever leaves the club
      // stops reaching it at once
      "Cache-Control": "private, no-store",
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeFilename(resource.name)}`,
    },
  });
}

export async function DELETE(_request: Request, { params }: Params): Promise<Response> {
  const { orgId, id } = await params;
  const auth = await requireApiOrgRole(orgId, ORG_ROLES["clubResource.write"]);
  if (auth instanceof Response) {
    return auth;
  }

  const resourceId = idSchema.safeParse(id);
  if (!resourceId.success) {
    return NOT_FOUND();
  }

  // Row first, file second: if the unlink fails, a file is left without its row (the
  // daily sweep removes it), never a row without its file. The row and its notifications
  // in one transaction, so the file goes only after the commit. READ COMMITTED, as the POST
  let resource: { path: string };
  try {
    resource = await prisma.$transaction(async (tx) => {
      const deleted = await tx.clubResource.delete({
        where: { id: resourceId.data, orgId },
        select: { path: true },
      });
      // The whole club but the author, who already knows. Known limit (#238): a deadlock
      // or P2003 with an account deletion, see notifyClubMembers
      await notifyClubMembers(tx, notify, {
        orgId,
        roles: ["manager", "athlete"],
        excludeUserId: auth.user.id,
        type: CLUB_RESOURCE_DELETED,
        payload: { orgId, resourceId: resourceId.data },
      });
      return deleted;
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    // P2025: no row with that id in this club. Another club's id, or already deleted
    // (a double click, another Manager)
    if (hasPrismaCode(error, "P2025")) {
      return NOT_FOUND();
    }
    throw error;
  }

  try {
    await unlink(path.join(UPLOADS_DIR, resource.path));
  } catch (error) {
    // For the club the resource is already gone: the daily sweep removes the file
    console.error("Could not remove club resource file", resourceId.data, resource.path, error);
  }

  return Response.json({ deleted: true });
}
