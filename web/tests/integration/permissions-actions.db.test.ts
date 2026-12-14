// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockAccountAction, deleteAccountAction as adminDeleteAccountAction, makeAdminAction, removeAdminAction, unblockAccountAction, updateAccountNickAction } from "@/lib/admin/actions";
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
  assignManagerAction,
  cancelOrganizationDeletionAction,
  createOrganizationAction,
  expelMemberAction,
  inviteByEmailAction,
  inviteUserAction,
  leaveClubAction,
  removeManagerAction,
  reviewRequestAction,
  revokeInvitationAction,
  scheduleOrganizationDeletionAction,
  updateOrganizationAction,
} from "@/lib/org/actions";
import {
  assignTrainingTemplateAction,
  createCustomizedSessionAction,
  createFreeSessionAction,
  createFreeSessionWithLogAction,
  createSessionLogAction,
  createTrainingTemplateAction,
  deleteFreeSessionAction,
  deleteManagerSessionAction,
  deleteSessionLogAction,
  deleteTrainingTemplateAction,
  getAthleteScheduleAction,
  getSessionLogAction,
  getTrainingTemplateAction,
  listAthleteSessionLogsAction,
  listClubSessionsAction,
  listSessionLogsForSessionAction,
  listTrainingTemplatesAction,
  updateFreeSessionAction,
  updateManagerSessionAction,
  updateSessionLogAction,
  updateTrainingTemplateAction,
} from "@/lib/training/actions";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the Server Actions of Phase 2 (#367, matrix #2): the real guards,
// services and database; only the session is faked. Next's redirect(), notFound() and
// forbidden() throw to leave the action, so they are turned into a value to compare.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new GuardSignal(`redirect ${url}`);
  },
  notFound: (): never => {
    throw new GuardSignal("404");
  },
  forbidden: (): never => {
    throw new GuardSignal("403");
  },
}));

// Only what the permission guards throw counts as their answer: a service may also answer 404
// or 403 for a resource that is not the caller's (an Athlete reading another's session)
class GuardSignal extends Error {
  readonly fromGuard = /permissions\/require-/.test(new Error().stack ?? "");
}

const PREFIX = "permissions-actions-";
const MISSING_ID = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";
const SIGNED_OUT = "redirect /auth/signed-out";
const BLOCKED = "redirect /auth/signed-out?reason=blocked";

// "passed" = the guard let the call in (what the service then answers is not this battery's concern)
type Outcome = typeof SIGNED_OUT | typeof BLOCKED | "404" | "403" | "passed";

async function outcomeOf(call: () => Promise<unknown>): Promise<Outcome> {
  try {
    await call();
    return "passed";
  } catch (error) {
    if (error instanceof GuardSignal && error.fromGuard) {
      return error.message as Outcome;
    }
    // Anything else came from past the guard
    return "passed";
  }
}

let world: PermissionWorld;
let groupId: string;

beforeEach(async () => {
  world = await createWorld(PREFIX);
  groupId = (await prisma.group.create({ data: { orgId: world.clubA.id, name: `${PREFIX}group` } })).id;
});
afterEach(async () => {
  await destroyWorld(PREFIX);
});
afterAll(async () => {
  await prisma.$disconnect();
});

type Persona =
  | "nobody"
  | "blocked"
  | "admin"
  | "managerA"
  | "athleteA"
  | "otherAthleteA"
  | "managerB"
  | "athleteB"
  | "loner";
const PERSONAS: Persona[] = [
  "nobody",
  "blocked",
  "admin",
  "managerA",
  "athleteA",
  "otherAthleteA",
  "managerB",
  "athleteB",
  "loner",
];

function signInPersona(persona: Persona): void {
  const users = {
    nobody: null,
    blocked: world.blockedAthleteA,
    admin: world.admin,
    managerA: world.managerA,
    athleteA: world.athleteA,
    otherAthleteA: world.otherAthleteA,
    managerB: world.managerB,
    athleteB: world.athleteB,
    loner: world.loner,
  };
  signInAs(users[persona]);
}

// What the matrix says for a call on club A that needs one of `roles`
function expectedOnClubA(persona: Persona, roles: readonly string[]): Outcome {
  switch (persona) {
    case "nobody":
      return SIGNED_OUT;
    case "blocked":
      return BLOCKED;
    case "admin":
      // Not a member: only the rows that name the Admin let them in
      return roles.includes("admin") ? "passed" : "404";
    case "managerA":
      return roles.includes("manager") ? "passed" : "403";
    case "athleteA":
    case "otherAthleteA":
      return roles.includes("athlete") ? "passed" : "403";
    case "managerB":
    case "athleteB":
    case "loner":
      // Another club's people learn nothing about this one
      return "404";
  }
}

const form = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

interface ClubAction {
  name: string;
  roles: readonly string[];
  call: (orgId: string) => Promise<unknown>;
}

const SCHEDULE_ROLES = ORG_ROLES["session.read"].filter((role) =>
  (ORG_ROLES["freeSession.read"] as readonly string[]).includes(role),
);
const FREE_WITH_LOG_ROLES = ORG_ROLES["freeSession.write"].filter((role) =>
  (ORG_ROLES["sessionMetrics.write"] as readonly string[]).includes(role),
);

// Every Server Action that checks a club role, with the row of the matrix it must follow
const CLUB_ACTIONS: ClubAction[] = [
  // Club
  { name: "updateOrganizationAction", roles: ORG_ROLES["organization.updateDescription"], call: (o) => updateOrganizationAction(o, null, form()) },
  { name: "inviteUserAction", roles: ORG_ROLES["invitation.manage"], call: (o) => inviteUserAction(o, null, form()) },
  { name: "inviteByEmailAction", roles: ORG_ROLES["invitation.manage"], call: (o) => inviteByEmailAction(o, null, form()) },
  { name: "revokeInvitationAction", roles: ORG_ROLES["invitation.manage"], call: (o) => revokeInvitationAction(o, null, form()) },
  { name: "reviewRequestAction", roles: ORG_ROLES["membershipRequest.review"], call: (o) => reviewRequestAction(o, null, form()) },
  { name: "leaveClubAction", roles: ORG_ROLES["membership.leave"], call: (o) => leaveClubAction(o) },
  { name: "expelMemberAction", roles: ORG_ROLES["member.expel"], call: (o) => expelMemberAction(o, null, form()) },
  // Groups
  { name: "createGroupAction", roles: ORG_ROLES["group.write"], call: (o) => createGroupAction(o, null, form()) },
  { name: "updateGroupAction", roles: ORG_ROLES["group.write"], call: (o) => updateGroupAction(o, groupId, null, form()) },
  { name: "addGroupMemberAction", roles: ORG_ROLES["group.write"], call: (o) => addGroupMemberAction(o, groupId, null, form()) },
  { name: "removeGroupMemberAction", roles: ORG_ROLES["group.write"], call: (o) => removeGroupMemberAction(o, groupId, null, form()) },
  { name: "listGroupMembersAction", roles: ORG_ROLES["group.write"], call: (o) => listGroupMembersAction(o, groupId) },
  { name: "deleteGroupAction", roles: ORG_ROLES["group.delete"], call: (o) => deleteGroupAction(o, groupId) },
  { name: "listGroupsAction", roles: ORG_ROLES["group.read"], call: (o) => listGroupsAction(o) },
  { name: "getGroupAction", roles: ORG_ROLES["group.read"], call: (o) => getGroupAction(o, groupId) },
  // Training: templates
  { name: "listTrainingTemplatesAction", roles: ORG_ROLES["trainingTemplate.read"], call: (o) => listTrainingTemplatesAction(o) },
  { name: "getTrainingTemplateAction", roles: ORG_ROLES["trainingTemplate.read"], call: (o) => getTrainingTemplateAction(o, MISSING_ID) },
  { name: "createTrainingTemplateAction", roles: ORG_ROLES["trainingTemplate.write"], call: (o) => createTrainingTemplateAction(o, {}) },
  { name: "updateTrainingTemplateAction", roles: ORG_ROLES["trainingTemplate.write"], call: (o) => updateTrainingTemplateAction(o, MISSING_ID, {}) },
  { name: "deleteTrainingTemplateAction", roles: ORG_ROLES["trainingTemplate.write"], call: (o) => deleteTrainingTemplateAction(o, MISSING_ID) },
  { name: "assignTrainingTemplateAction", roles: ORG_ROLES["trainingTemplate.write"], call: (o) => assignTrainingTemplateAction(o, {}) },
  // Training: sessions
  { name: "getAthleteScheduleAction", roles: SCHEDULE_ROLES, call: (o) => getAthleteScheduleAction(o) },
  { name: "listClubSessionsAction", roles: SCHEDULE_ROLES, call: (o) => listClubSessionsAction(o) },
  { name: "createCustomizedSessionAction", roles: ORG_ROLES["session.write"], call: (o) => createCustomizedSessionAction(o, {}) },
  { name: "updateManagerSessionAction", roles: ORG_ROLES["session.write"], call: (o) => updateManagerSessionAction(o, MISSING_ID, {}) },
  { name: "deleteManagerSessionAction", roles: ORG_ROLES["session.write"], call: (o) => deleteManagerSessionAction(o, MISSING_ID) },
  { name: "createFreeSessionAction", roles: ORG_ROLES["freeSession.write"], call: (o) => createFreeSessionAction(o, {}) },
  { name: "updateFreeSessionAction", roles: ORG_ROLES["freeSession.write"], call: (o) => updateFreeSessionAction(o, MISSING_ID, {}) },
  { name: "deleteFreeSessionAction", roles: ORG_ROLES["freeSession.write"], call: (o) => deleteFreeSessionAction(o, MISSING_ID) },
  // Training: session logs (RPE). The Admin is in none of these rows
  { name: "createSessionLogAction", roles: ORG_ROLES["sessionMetrics.write"], call: (o) => createSessionLogAction(o, MISSING_ID, {}) },
  { name: "updateSessionLogAction", roles: ORG_ROLES["sessionMetrics.write"], call: (o) => updateSessionLogAction(o, MISSING_ID, {}) },
  { name: "deleteSessionLogAction", roles: ORG_ROLES["sessionMetrics.write"], call: (o) => deleteSessionLogAction(o, MISSING_ID) },
  { name: "createFreeSessionWithLogAction", roles: FREE_WITH_LOG_ROLES, call: (o) => createFreeSessionWithLogAction(o, {}) },
  { name: "getSessionLogAction", roles: ORG_ROLES["sessionMetrics.read"], call: (o) => getSessionLogAction(o, MISSING_ID) },
  { name: "listSessionLogsForSessionAction", roles: ORG_ROLES["sessionMetrics.read"], call: (o) => listSessionLogsForSessionAction(o, MISSING_ID) },
  { name: "listAthleteSessionLogsAction", roles: ORG_ROLES["sessionMetrics.read"], call: (o) => listAthleteSessionLogsAction(o) },
];

describe("Permissions: club actions follow the matrix, for every kind of user", () => {
  const cases = CLUB_ACTIONS.flatMap((action) => PERSONAS.map((persona) => [action.name, persona, action] as const));

  it.each(cases)("%s as %s", async (_name, persona, action) => {
    signInPersona(persona);

    expect(await outcomeOf(() => action.call(world.clubA.id))).toBe(expectedOnClubA(persona, action.roles));
  });

  // A malformed id is no club: the same answer as for a club that does not exist
  it.each(CLUB_ACTIONS.map((action) => [action.name, action] as const))(
    "%s answers 404 to a club id that is not valid",
    async (_name, action) => {
      signInAs(world.managerA);

      expect(await outcomeOf(() => action.call("not-a-uuid"))).toBe("404");
    },
  );

  it.each(CLUB_ACTIONS.map((action) => [action.name, action] as const))(
    "%s answers 404 to a club that does not exist, even to the Admin",
    async (_name, action) => {
      signInAs(world.admin);

      expect(await outcomeOf(() => action.call(MISSING_ID))).toBe("404");
    },
  );
});

describe("Permissions: a refused call changes nothing", () => {
  it("an Athlete cannot create, rename or delete a Group", async () => {
    signInAs(world.athleteA);

    await outcomeOf(() => createGroupAction(world.clubA.id, null, form({ name: "x", level: "a", objective: "b" })));
    await outcomeOf(() => updateGroupAction(world.clubA.id, groupId, null, form({ name: "renamed", level: "a", objective: "b" })));
    await outcomeOf(() => deleteGroupAction(world.clubA.id, groupId));

    const groups = await prisma.group.findMany({ where: { orgId: world.clubA.id } });
    expect(groups.map((group) => group.name)).toEqual([`${PREFIX}group`]);
  });

  it("the Manager of another club cannot delete a Group, add Athletes or expel", async () => {
    signInAs(world.managerB);

    await outcomeOf(() => deleteGroupAction(world.clubA.id, groupId));
    await outcomeOf(() => addGroupMemberAction(world.clubA.id, groupId, null, form({ userId: world.athleteA.id })));
    await outcomeOf(() => expelMemberAction(world.clubA.id, null, form({ userId: world.athleteA.id })));

    expect(await prisma.group.count({ where: { id: groupId } })).toBe(1);
    expect(await prisma.groupMember.count({ where: { groupId } })).toBe(0);
    expect(await prisma.membership.count({ where: { userId: world.athleteA.id, orgId: world.clubA.id } })).toBe(1);
  });

  it("an Athlete cannot expel a club-mate", async () => {
    signInAs(world.athleteA);

    expect(await outcomeOf(() => expelMemberAction(world.clubA.id, null, form({ userId: world.otherAthleteA.id })))).toBe("403");

    expect(
      await prisma.membership.count({ where: { userId: world.otherAthleteA.id, orgId: world.clubA.id } }),
    ).toBe(1);
  });

  it("a Group of club A cannot be deleted through club B, by the Manager of club B", async () => {
    signInAs(world.managerB);

    await outcomeOf(() => deleteGroupAction(world.clubB.id, groupId));

    expect(await prisma.group.count({ where: { id: groupId } })).toBe(1);
  });

  it("the Admin can expel and delete a Group, and it is audited", async () => {
    signInAs(world.admin);

    expect(await outcomeOf(() => deleteGroupAction(world.clubA.id, groupId))).toBe("passed");
    expect(await prisma.group.count({ where: { id: groupId } })).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { actorId: world.admin.id, actorRole: "admin", action: "delete", resource: "group", resourceId: groupId },
      }),
    ).toBe(1);

    expect(
      await outcomeOf(() => expelMemberAction(world.clubA.id, null, form({ userId: world.athleteA.id }))),
    ).toBe("passed");
    expect(await prisma.membership.count({ where: { userId: world.athleteA.id, orgId: world.clubA.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: world.admin.id,
          actorRole: "admin",
          action: "delete",
          resource: "membership",
          subjectId: world.athleteA.id,
          resourceId: world.clubA.id,
        },
      }),
    ).toBe(1);
  });
});

describe("Permissions: access ends with the next call", () => {
  it("an Athlete expelled from the club loses its actions at once", async () => {
    signInAs(world.athleteA);
    expect(await outcomeOf(() => listGroupsAction(world.clubA.id))).toBe("passed");

    await prisma.membership.delete({ where: { userId_orgId: { userId: world.athleteA.id, orgId: world.clubA.id } } });

    expect(await outcomeOf(() => listGroupsAction(world.clubA.id))).toBe("404");
  });

  it("a Manager demoted to Athlete loses the Manager actions at once", async () => {
    signInAs(world.managerA);
    expect(await outcomeOf(() => createGroupAction(world.clubA.id, null, form()))).toBe("passed");

    await prisma.membership.update({
      where: { userId_orgId: { userId: world.managerA.id, orgId: world.clubA.id } },
      data: { role: "athlete" },
    });

    expect(await outcomeOf(() => createGroupAction(world.clubA.id, null, form()))).toBe("403");
  });

  it("an account blocked in the middle of a session is sent out on the next action", async () => {
    signInAs(world.managerA);
    expect(await outcomeOf(() => listGroupsAction(world.clubA.id))).toBe("passed");

    await prisma.user.update({ where: { id: world.managerA.id }, data: { blockedAt: new Date() } });

    expect(await outcomeOf(() => listGroupsAction(world.clubA.id))).toBe(BLOCKED);
  });
});

// The Admin actions that need requireAdmin: 404 for anyone who is not an Admin
const ADMIN_ACTIONS: Array<[string, () => Promise<unknown>]> = [
  ["createOrganizationAction", () => createOrganizationAction(null, form())],
  ["assignManagerAction", () => assignManagerAction(MISSING_ID, null, form())],
  ["removeManagerAction", () => removeManagerAction(MISSING_ID, null, form())],
  ["scheduleOrganizationDeletionAction", () => scheduleOrganizationDeletionAction(MISSING_ID)],
  ["cancelOrganizationDeletionAction", () => cancelOrganizationDeletionAction(MISSING_ID)],
  ["blockAccountAction", () => blockAccountAction(null, form())],
  ["unblockAccountAction", () => unblockAccountAction(null, form())],
  ["updateAccountNickAction", () => updateAccountNickAction(null, form())],
  ["makeAdminAction", () => makeAdminAction(null, form())],
  ["removeAdminAction", () => removeAdminAction(null, form())],
  ["admin deleteAccountAction", () => adminDeleteAccountAction(null, form())],
];

describe("Permissions: Admin actions", () => {
  const cases = ADMIN_ACTIONS.flatMap(([name, call]) =>
    PERSONAS.map((persona) => [name, persona, call] as const),
  );

  it.each(cases)("%s as %s", async (_name, persona, call) => {
    signInPersona(persona);
    const expected: Outcome =
      persona === "nobody" ? SIGNED_OUT : persona === "blocked" ? BLOCKED : persona === "admin" ? "passed" : "404";

    expect(await outcomeOf(call)).toBe(expected);
  });

  it("a Manager cannot block an account, nor make themselves Admin", async () => {
    signInAs(world.managerA);

    await outcomeOf(() => blockAccountAction(null, form({ accountId: world.athleteA.id })));
    await outcomeOf(() => makeAdminAction(null, form({ accountId: world.managerA.id })));

    const [athlete, manager] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: world.athleteA.id } }),
      prisma.user.findUniqueOrThrow({ where: { id: world.managerA.id } }),
    ]);
    expect(athlete.blockedAt).toBeNull();
    expect(manager.roleGlobal).not.toBe("admin");
  });

  it("an Admin cannot be made Manager of a club (CONTEXT.md)", async () => {
    signInAs(world.admin);

    await outcomeOf(() => assignManagerAction(world.clubA.id, null, form({ userId: world.admin.id })));

    expect(await prisma.membership.count({ where: { userId: world.admin.id } })).toBe(0);
  });
});
