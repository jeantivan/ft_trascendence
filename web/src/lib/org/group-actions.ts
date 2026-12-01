"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { ZodError } from "zod";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import {
  AlreadyGroupMemberError,
  BlockedAccountError,
  GroupAccessDeniedError,
  GroupNotFoundError,
  GroupService,
  NotClubAthleteError,
  NotGroupMemberError,
  OrganizationNotFoundError,
  UserNotFoundError,
} from "./group-service";
import type { GroupDetail } from "./group-repository";
import { idSchema } from "./schemas";

export type GroupActionResult =
  | { success: true }
  | { success: false; error: string };

export type CreateGroupActionResult =
  | { success: true; groupId: string }
  | { success: false; error: string };

const groupService = new GroupService();

// Reads and mutations. Every action here takes the club and the Group as
// bound arguments (createGroupAction.bind(null, orgId)); neither is trusted: requireOrgRole checks
// the session user's role in that club (404 if not a member, 403 without the role) and the
// repository only finds a Group of that same club. The ids are checked for format only.
// Form fields: name, level, objective (create and update); userId (members).

const INVALID_GROUP: GroupActionResult = { success: false, error: "Grupo no válido" };

// The service re-reads the role in the database: if it was revoked since requireOrgRole, answer as
// requireOrgRole would have (these throw, so call it from a catch block)
function accessDenied(error: GroupAccessDeniedError): never {
  switch (error.reason) {
    case "no-session":
      redirect("/auth/signed-out");
    case "blocked":
      redirect("/auth/signed-out?reason=blocked");
    case "not-member":
      notFound();
    case "wrong-role":
      forbidden();
  }
}

// Expected errors of these actions; anything else propagates. A Group of another club answers
// like one that does not exist: 404 (notFound() throws, so this is called from a catch block)
function groupErrorResult(error: unknown): { success: false; error: string } {
  if (error instanceof GroupAccessDeniedError) {
    accessDenied(error);
  }
  if (error instanceof ZodError) {
    return { success: false, error: "Nombre, nivel u objetivo no válidos" };
  }
  if (error instanceof GroupNotFoundError) {
    notFound();
  }
  if (error instanceof OrganizationNotFoundError) {
    return { success: false, error: "El club ya no existe" };
  }
  if (error instanceof BlockedAccountError) {
    return { success: false, error: "La cuenta está bloqueada y no puede añadirse a un grupo" };
  }
  if (error instanceof NotClubAthleteError) {
    return { success: false, error: "Solo se puede añadir a un Athlete del club" };
  }
  if (error instanceof AlreadyGroupMemberError) {
    return { success: false, error: "El Athlete ya está en el grupo" };
  }
  if (error instanceof NotGroupMemberError) {
    return { success: false, error: "El Athlete no está en el grupo" };
  }
  throw error;
}

// A missing field becomes undefined and a file stays a File: the schema rejects both
function groupInputFromForm(formData: FormData) {
  return {
    name: formData.get("name") ?? undefined,
    level: formData.get("level") ?? undefined,
    objective: formData.get("objective") ?? undefined,
  };
}

// Manager only (group.write)
export async function createGroupAction(
  orgId: string,
  _prevState: unknown,
  formData: FormData
): Promise<CreateGroupActionResult> {
  // Outside try/catch: it checks the session and throws to redirect or reject
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);

  const club = idSchema.safeParse(orgId);
  if (!club.success) {
    return { success: false, error: "Club no válido" };
  }
  try {
    const group = await groupService.createGroup(club.data, groupInputFromForm(formData));
    revalidatePath("/club");
    return { success: true, groupId: group.id };
  } catch (error) {
    return groupErrorResult(error);
  }
}

// Manager only (group.write). Sends all three fields
export async function updateGroupAction(
  orgId: string,
  groupId: string,
  _prevState: unknown,
  formData: FormData
): Promise<GroupActionResult> {
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);

  const club = idSchema.safeParse(orgId);
  const group = idSchema.safeParse(groupId);
  if (!club.success || !group.success) {
    return INVALID_GROUP;
  }
  try {
    await groupService.updateGroup(club.data, group.data, groupInputFromForm(formData));
  } catch (error) {
    return groupErrorResult(error);
  }
  revalidatePath("/club");
  return { success: true };
}

// Manager or Admin (group.delete). The Admin need not be a member: the service writes the audit
// row when the role it verifies is "admin"
export async function deleteGroupAction(orgId: string, groupId: string): Promise<GroupActionResult> {
  await requireOrgRole(orgId, ORG_ROLES["group.delete"]);

  const club = idSchema.safeParse(orgId);
  const group = idSchema.safeParse(groupId);
  if (!club.success || !group.success) {
    return INVALID_GROUP;
  }
  try {
    await groupService.deleteGroup(club.data, group.data);
  } catch (error) {
    return groupErrorResult(error);
  }
  revalidatePath("/club");
  return { success: true };
}

// Manager only (group.write). Field: userId
export async function addGroupMemberAction(
  orgId: string,
  groupId: string,
  _prevState: unknown,
  formData: FormData
): Promise<GroupActionResult> {
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);
  return changeMember(orgId, groupId, formData, "Solo se puede añadir a un Athlete del club", (club, group, user) =>
    groupService.addMember(club, group, user)
  );
}

// Manager only (group.write). Field: userId
export async function removeGroupMemberAction(
  orgId: string,
  groupId: string,
  _prevState: unknown,
  formData: FormData
): Promise<GroupActionResult> {
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);
  return changeMember(orgId, groupId, formData, "El Athlete no está en el grupo", (club, group, user) =>
    groupService.removeMember(club, group, user)
  );
}

async function changeMember(
  orgId: string,
  groupId: string,
  formData: FormData,
  userNotFoundError: string,
  change: (orgId: string, groupId: string, userId: string) => Promise<void>
): Promise<GroupActionResult> {
  const club = idSchema.safeParse(orgId);
  const group = idSchema.safeParse(groupId);
  const user = idSchema.safeParse(formData.get("userId"));
  if (!club.success || !group.success) {
    return INVALID_GROUP;
  }
  if (!user.success) {
    return { success: false, error: "Usuario no válido" };
  }
  try {
    await change(club.data, group.data, user.data);
  } catch (error) {
    // Same answer as non-athlete / non-member so Managers cannot probe external user UUIDs
    if (error instanceof UserNotFoundError) {
      return { success: false, error: userNotFoundError };
    }
    return groupErrorResult(error);
  }
  revalidatePath("/club");
  return { success: true };
}

// Reads. They throw notFound() for a Group that is not visible to the caller: a malformed id, one of
// another club, a missing one, or (for an Athlete) one they are not in: all the same answer

// A read has no result to put an error in: a Group or club that is gone (or never visible) is a 404,
// anything else propagates
function readFailure(error: unknown): never {
  if (error instanceof GroupAccessDeniedError) {
    accessDenied(error);
  }
  if (error instanceof GroupNotFoundError || error instanceof OrganizationNotFoundError) {
    notFound();
  }
  throw error;
}

// group.read: a Manager or an Admin gets every Group of the club, an Athlete only their own
export async function listGroupsAction(orgId: string): Promise<GroupDetail[]> {
  await requireOrgRole(orgId, ORG_ROLES["group.read"]);

  const club = idSchema.safeParse(orgId);
  if (!club.success) {
    notFound();
  }
  try {
    return await groupService.listGroups(club.data);
  } catch (error) {
    return readFailure(error);
  }
}

// group.read
export async function getGroupAction(orgId: string, groupId: string): Promise<GroupDetail> {
  await requireOrgRole(orgId, ORG_ROLES["group.read"]);

  const club = idSchema.safeParse(orgId);
  const group = idSchema.safeParse(groupId);
  if (!club.success || !group.success) {
    notFound();
  }
  try {
    return await groupService.getGroup(club.data, group.data);
  } catch (error) {
    return readFailure(error);
  }
}

// group.write (Manager only): who is in the Group
export async function listGroupMembersAction(orgId: string, groupId: string): Promise<string[]> {
  await requireOrgRole(orgId, ORG_ROLES["group.write"]);

  const club = idSchema.safeParse(orgId);
  const group = idSchema.safeParse(groupId);
  if (!club.success || !group.success) {
    notFound();
  }
  try {
    return await groupService.listMemberIds(club.data, group.data);
  } catch (error) {
    return readFailure(error);
  }
}
