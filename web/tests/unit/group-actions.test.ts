import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addGroupMemberAction,
  createGroupAction,
  deleteGroupAction,
  getGroupAction,
  listGroupMembersAction,
  listGroupsAction,
  removeGroupMemberAction,
  updateGroupAction,
} from "@/lib/org/group-actions";
import {
  AlreadyGroupMemberError,
  BlockedAccountError,
  GroupAccessDeniedError,
  GroupNotFoundError,
  NotClubAthleteError,
  OrganizationNotFoundError,
  UserNotFoundError,
} from "@/lib/org/group-service";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { ZodError } from "zod";

const listGroups = vi.hoisted(() => vi.fn());
const getGroup = vi.hoisted(() => vi.fn());
const listMemberIds = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn());
const forbidden = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());
const createGroup = vi.hoisted(() => vi.fn());
const updateGroup = vi.hoisted(() => vi.fn());
const deleteGroup = vi.hoisted(() => vi.fn());
const addMember = vi.hoisted(() => vi.fn());
const removeMember = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ notFound, forbidden, redirect }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
// Real error classes, fake service
vi.mock("@/lib/org/group-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org/group-service")>()),
  GroupService: class {
    createGroup = createGroup;
    updateGroup = updateGroup;
    deleteGroup = deleteGroup;
    addMember = addMember;
    removeMember = removeMember;
    listGroups = listGroups;
    getGroup = getGroup;
    listMemberIds = listMemberIds;
  },
}));

// The permission helpers end by throwing a Next signal (notFound(), forbidden()); any error stands for it
class ForbiddenSignal extends Error {}
class NotFoundSignal extends Error {}
class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(url);
  }
}

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const MANAGER = { id: "manager-from-session", email: "m@b.c", nick: "Uno", roleGlobal: "user" as const };
const ADMIN = { id: "admin-from-session", email: "a@b.c", nick: "Admin", roleGlobal: "admin" as const };

function formWith(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

const GROUP_FORM = { name: "Maratón sub-4", level: "Intermedio", objective: "Maratón" };
const MEMBER_FORM = { userId: USER_ID };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireOrgRole).mockResolvedValue({ user: MANAGER, role: "manager" });
  createGroup.mockResolvedValue({ id: GROUP_ID });
  notFound.mockImplementation(() => {
    throw new NotFoundSignal();
  });
  forbidden.mockImplementation(() => {
    throw new ForbiddenSignal();
  });
  redirect.mockImplementation((url: string) => {
    throw new RedirectSignal(url);
  });
});

// Each action with the permission row it must ask for
const MUTATIONS: [string, string, () => Promise<unknown>][] = [
  ["createGroupAction", "group.write", () => createGroupAction(ORG_ID, null, formWith(GROUP_FORM))],
  ["updateGroupAction", "group.write", () => updateGroupAction(ORG_ID, GROUP_ID, null, formWith(GROUP_FORM))],
  ["addGroupMemberAction", "group.write", () => addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))],
  ["removeGroupMemberAction", "group.write", () => removeGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))],
  ["deleteGroupAction", "group.delete", () => deleteGroupAction(ORG_ID, GROUP_ID)],
];

describe.each(MUTATIONS)("%s", (_name, row, run) => {
  it("asks for the permission row of the matrix", async () => {
    await run();

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES[row as keyof typeof ORG_ROLES]);
  });

  it("403: a member without the role is rejected and nothing is written", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new ForbiddenSignal());

    await expect(run()).rejects.toBeInstanceOf(ForbiddenSignal);
    for (const fn of [createGroup, updateGroup, deleteGroup, addMember, removeMember]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("404: someone who is not in the club is rejected and nothing is written", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new NotFoundSignal());

    await expect(run()).rejects.toBeInstanceOf(NotFoundSignal);
    for (const fn of [createGroup, updateGroup, deleteGroup, addMember, removeMember]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("createGroupAction", () => {
  it("creates the Group and returns its id", async () => {
    createGroup.mockResolvedValue({ id: GROUP_ID });

    const result = await createGroupAction(ORG_ID, null, formWith(GROUP_FORM));

    expect(result).toEqual({ success: true, groupId: GROUP_ID });
    expect(createGroup).toHaveBeenCalledWith(ORG_ID, GROUP_FORM);
  });

  it("turns a schema error into a message", async () => {
    createGroup.mockRejectedValue(new ZodError([]));

    const result = await createGroupAction(ORG_ID, null, formWith({ name: "x" }));

    expect(result).toEqual({ success: false, error: "Nombre, nivel u objetivo no válidos" });
  });

  it("rejects a club id that is not a uuid without calling the service", async () => {
    const result = await createGroupAction("no-es-un-id", null, formWith(GROUP_FORM));

    expect(result.success).toBe(false);
    expect(createGroup).not.toHaveBeenCalled();
  });
});

describe("updateGroupAction", () => {
  it("404: a Group of another club or a missing one gives notFound()", async () => {
    updateGroup.mockRejectedValue(new GroupNotFoundError());

    await expect(updateGroupAction(ORG_ID, GROUP_ID, null, formWith(GROUP_FORM))).rejects.toBeInstanceOf(
      NotFoundSignal
    );
  });

  it("rejects a Group id that is not a uuid", async () => {
    const result = await updateGroupAction(ORG_ID, "x", null, formWith(GROUP_FORM));

    expect(result).toEqual({ success: false, error: "Grupo no válido" });
    expect(updateGroup).not.toHaveBeenCalled();
  });
});

describe("deleteGroupAction", () => {
  it("an Admin who is not a member can delete: the service gets only the club and the Group", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ADMIN, role: "admin" });

    const result = await deleteGroupAction(ORG_ID, GROUP_ID);

    expect(result).toEqual({ success: true });
    expect(deleteGroup).toHaveBeenCalledWith(ORG_ID, GROUP_ID);
  });

  it("404: a Group that does not exist in that club gives notFound()", async () => {
    deleteGroup.mockRejectedValue(new GroupNotFoundError());

    await expect(deleteGroupAction(ORG_ID, GROUP_ID)).rejects.toBeInstanceOf(NotFoundSignal);
  });
});

describe("members", () => {
  it("adds and removes the Athlete named in the form", async () => {
    expect(await addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))).toEqual({ success: true });
    expect(await removeGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))).toEqual({ success: true });

    expect(addMember).toHaveBeenCalledWith(ORG_ID, GROUP_ID, USER_ID);
    expect(removeMember).toHaveBeenCalledWith(ORG_ID, GROUP_ID, USER_ID);
  });

  it("explains a user who is not an Athlete of the club and one already in the Group", async () => {
    addMember.mockRejectedValueOnce(new NotClubAthleteError());
    addMember.mockRejectedValueOnce(new AlreadyGroupMemberError());

    const notAthlete = await addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM));
    const already = await addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM));

    expect(notAthlete).toEqual({ success: false, error: "Solo se puede añadir a un Athlete del club" });
    expect(already).toEqual({ success: false, error: "El Athlete ya está en el grupo" });
  });

  it("hides whether an unknown external userId exists behind the same club/group error", async () => {
    addMember.mockRejectedValueOnce(new UserNotFoundError());
    removeMember.mockRejectedValueOnce(new UserNotFoundError());

    await expect(addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))).resolves.toEqual({
      success: false,
      error: "Solo se puede añadir a un Athlete del club",
    });
    await expect(removeGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM))).resolves.toEqual({
      success: false,
      error: "El Athlete no está en el grupo",
    });
  });

  it("explains that a blocked account cannot be added", async () => {
    addMember.mockRejectedValue(new BlockedAccountError());

    const result = await addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith(MEMBER_FORM));

    expect(result).toEqual({ success: false, error: "La cuenta está bloqueada y no puede añadirse a un grupo" });
  });

  it("rejects a missing or malformed userId", async () => {
    const result = await addGroupMemberAction(ORG_ID, GROUP_ID, null, formWith({ userId: "x" }));

    expect(result).toEqual({ success: false, error: "Usuario no válido" });
    expect(addMember).not.toHaveBeenCalled();
  });
});

describe("read actions", () => {
  const ATHLETE = { id: "athlete-from-session", email: "a@b.c", nick: "Ath", roleGlobal: "user" as const };

  it.each([
    ["listGroupsAction", () => listGroupsAction(ORG_ID)],
    ["getGroupAction", () => getGroupAction(ORG_ID, GROUP_ID)],
  ])("%s asks for group.read and leaves who the caller is to the service", async (name, run) => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: ATHLETE, role: "athlete" });
    listGroups.mockResolvedValue([]);
    getGroup.mockResolvedValue({ id: GROUP_ID });

    await run();

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["group.read"]);
    expect(name === "listGroupsAction" ? listGroups : getGroup).toHaveBeenCalledWith(
      ...(name === "listGroupsAction" ? [ORG_ID] : [ORG_ID, GROUP_ID]),
    );
  });

  it.each([
    ["listGroupsAction", () => listGroupsAction(ORG_ID)],
    ["getGroupAction", () => getGroupAction(ORG_ID, GROUP_ID)],
    ["listGroupMembersAction", () => listGroupMembersAction(ORG_ID, GROUP_ID)],
  ])("%s: 403 and 404 from the permission check propagate and nothing is read", async (_name, run) => {
    vi.mocked(requireOrgRole).mockRejectedValueOnce(new ForbiddenSignal());
    await expect(run()).rejects.toBeInstanceOf(ForbiddenSignal);

    vi.mocked(requireOrgRole).mockRejectedValueOnce(new NotFoundSignal());
    await expect(run()).rejects.toBeInstanceOf(NotFoundSignal);

    for (const fn of [listGroups, getGroup, listMemberIds]) expect(fn).not.toHaveBeenCalled();
  });

  it("getGroupAction: a Group of another club, a missing one or one the Athlete is not in gives notFound()", async () => {
    getGroup.mockRejectedValue(new GroupNotFoundError());

    await expect(getGroupAction(ORG_ID, GROUP_ID)).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("getGroupAction: a malformed id gives notFound() without reading", async () => {
    await expect(getGroupAction(ORG_ID, "x")).rejects.toBeInstanceOf(NotFoundSignal);
    expect(getGroup).not.toHaveBeenCalled();
  });

  it("listGroupMembersAction asks for group.write and gives notFound() for a missing Group", async () => {
    listMemberIds.mockRejectedValue(new GroupNotFoundError());

    await expect(listGroupMembersAction(ORG_ID, GROUP_ID)).rejects.toBeInstanceOf(NotFoundSignal);
    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["group.write"]);
  });

  it.each([
    ["listGroupsAction", () => listGroupsAction(ORG_ID), listGroups],
    ["getGroupAction", () => getGroupAction(ORG_ID, GROUP_ID), getGroup],
    ["listGroupMembersAction", () => listGroupMembersAction(ORG_ID, GROUP_ID), listMemberIds],
  ])("%s: a club deleted after the permission check gives notFound(), not a raw error", async (_name, run, service) => {
    service.mockRejectedValue(new OrganizationNotFoundError());

    await expect(run()).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("a read propagates an unexpected error as it is", async () => {
    const boom = new Error("db down");
    getGroup.mockRejectedValue(boom);

    await expect(getGroupAction(ORG_ID, GROUP_ID)).rejects.toBe(boom);
  });

  it("listGroupMembersAction returns the member ids", async () => {
    listMemberIds.mockResolvedValue([USER_ID]);

    expect(await listGroupMembersAction(ORG_ID, GROUP_ID)).toEqual([USER_ID]);
  });
});

// The service reads the role again; if it was revoked after requireOrgRole, the answer is the same
// as requireOrgRole's: 404 not a member, 403 wrong role, redirect without a session
describe("a role revoked between the Action's check and the service's", () => {
  const CASES: [string, () => Promise<unknown>, ((...a: never[]) => unknown)][] = [
    ["createGroupAction", () => createGroupAction(ORG_ID, null, formWith(GROUP_FORM)), createGroup],
    ["deleteGroupAction", () => deleteGroupAction(ORG_ID, GROUP_ID), deleteGroup],
    ["getGroupAction", () => getGroupAction(ORG_ID, GROUP_ID), getGroup],
    ["listGroupMembersAction", () => listGroupMembersAction(ORG_ID, GROUP_ID), listMemberIds],
  ];

  describe.each(CASES)("%s", (_name, run, serviceCall) => {
    it("not-member gives 404", async () => {
      (serviceCall as ReturnType<typeof vi.fn>).mockRejectedValue(new GroupAccessDeniedError("not-member"));
      await expect(run()).rejects.toBeInstanceOf(NotFoundSignal);
    });

    it("wrong-role gives 403", async () => {
      (serviceCall as ReturnType<typeof vi.fn>).mockRejectedValue(new GroupAccessDeniedError("wrong-role"));
      await expect(run()).rejects.toBeInstanceOf(ForbiddenSignal);
    });

    it("a lost session redirects", async () => {
      (serviceCall as ReturnType<typeof vi.fn>).mockRejectedValue(new GroupAccessDeniedError("no-session"));
      await expect(run()).rejects.toMatchObject({ url: "/auth/signed-out" });
    });
  });
});
