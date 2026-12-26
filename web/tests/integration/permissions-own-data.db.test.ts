// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteAccountAction, requestDeleteCodeAction } from "@/lib/gdpr/actions";
import {
  answerInvitationAction,
  requestToJoinAction,
  withdrawRequestAction,
} from "@/lib/org/actions";
import { getOwnSessionLogAction, listOwnSessionLogsAction } from "@/lib/training/actions";
import type { SessionLogExtra } from "@/lib/training/schemas";
import {
  giveHealthConsentAction,
  purgeHealthDataAction,
  updateEmailAction,
  updateNickAction,
  updatePasswordAction,
  updatePrivacyAction,
  withdrawHealthConsentAction,
} from "@/lib/user/actions";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { issueOtp } from "@/lib/gdpr/otp";
import { PrismaOtpRepository } from "@/lib/gdpr/prisma-otp-repository";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Permission battery for the actions that only ask for a session (#367, matrix #2): they must
// act on the session user's own data and on nobody else's. Real guards, services and
// database; only the session is faked. Every row is created here, none comes from the seed.
vi.mock("@/auth", async () => ({
  ...(await import("../support/permission-world")).authMock,
  signOut: async () => undefined,
}));
// The only other fake: the SMTP transport. Nothing is sent; each message is kept to read it
const mail = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; subject: string; text: string }>,
  smtpConfigured: true,
}));
vi.mock("@/lib/mail/smtp-mail-sender", () => ({
  createSmtpMailSender: () => {
    if (!mail.smtpConfigured) throw new Error("SMTP is not configured");
    return { send: async (message: { to: string; subject: string; text: string }) => void mail.sent.push(message) };
  },
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new Error(`redirect ${url}`);
  },
  notFound: (): never => {
    throw new Error("404");
  },
  forbidden: (): never => {
    throw new Error("403");
  },
}));

const PREFIX = "permissions-own-";
const SIGNED_OUT = "redirect /auth/signed-out";
const BLOCKED = "redirect /auth/signed-out?reason=blocked";

let world: PermissionWorld;

beforeEach(async () => {
  world = await createWorld(PREFIX);
});
afterEach(async () => {
  await destroyWorld(PREFIX);
});
afterAll(async () => {
  await prisma.$disconnect();
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

async function thrownBy(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "nothing thrown";
  } catch (error) {
    return (error as Error).message;
  }
}

// An invitation for `user` to club A sent by its Manager, and a request from `user` to club B
const invitationFor = (userId: string) =>
  prisma.membershipRequest.create({
    data: { orgId: world.clubA.id, userId, kind: "invite", createdBy: world.managerA.id },
  });
const requestFrom = (userId: string) =>
  prisma.membershipRequest.create({
    data: { orgId: world.clubB.id, userId, kind: "request", createdBy: userId },
  });
const statusOf = async (id: string) =>
  (await prisma.membershipRequest.findUniqueOrThrow({ where: { id } })).status;

// One free session with a log for the athlete, in club A. Only a completed one has RPE
async function loggedSession(athleteId: string, rpe: number | null, extra?: SessionLogExtra) {
  const session = await prisma.trainingSession.create({
    data: {
      orgId: world.clubA.id,
      origin: "free",
      sessionType: "rodaje",
      scheduledAt: new Date("2026-12-01T08:00:00Z"),
      athleteId,
    },
  });
  await prisma.sessionLog.create({
    data: {
      sessionId: session.id,
      athleteId,
      completed: rpe !== null,
      rpe,
      extra,
      performedAt: new Date("2026-12-01T09:00:00Z"),
    },
  });
  return session.id;
}

// What each action does with no session and with a blocked account: it leaves before touching data
const OWN_ACTIONS: Array<[string, () => Promise<unknown>]> = [
  ["requestToJoinAction", () => requestToJoinAction(world.clubB.id)],
  ["withdrawRequestAction", () => withdrawRequestAction(null, form({ requestId: world.clubB.id }))],
  [
    "answerInvitationAction",
    () => answerInvitationAction(null, form({ requestId: world.clubA.id, decision: "accept" })),
  ],
  ["getOwnSessionLogAction", () => getOwnSessionLogAction(world.clubA.id, world.clubA.id)],
  ["listOwnSessionLogsAction", () => listOwnSessionLogsAction()],
  ["updateNickAction", () => updateNickAction(null, form({ nick: "someone-else" }))],
  ["updateEmailAction", () => updateEmailAction(null, form({ email: "someone-else@example.com" }))],
  ["updatePasswordAction", () => updatePasswordAction(null, form({ newPassword: "x", confirmPassword: "x" }))],
  ["updatePrivacyAction", () => updatePrivacyAction({ statsPublic: true })],
  ["giveHealthConsentAction", () => giveHealthConsentAction()],
  ["withdrawHealthConsentAction", () => withdrawHealthConsentAction()],
  ["purgeHealthDataAction", () => purgeHealthDataAction()],
  ["requestDeleteCodeAction", () => requestDeleteCodeAction()],
  ["deleteAccountAction", () => deleteAccountAction(null, form({ code: "123456" }))],
];

describe("Permissions: own-data actions need a live account", () => {
  it.each(OWN_ACTIONS)("%s sends nobody to sign in", async (_name, call) => {
    signInAs(null);

    expect(await thrownBy(call)).toBe(SIGNED_OUT);
  });

  it.each(OWN_ACTIONS)("%s refuses a blocked account", async (_name, call) => {
    signInAs(world.blockedAthleteA);

    expect(await thrownBy(call)).toBe(BLOCKED);
  });
});

describe("Permissions: membership requests are only the user's own", () => {
  it("requestToJoinAction creates the request for the session user", async () => {
    signInAs(world.loner);

    expect(await requestToJoinAction(world.clubB.id)).toEqual({ success: true });

    const rows = await prisma.membershipRequest.findMany({ where: { orgId: world.clubB.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: world.loner.id, kind: "request", createdBy: world.loner.id });
  });

  it("withdrawRequestAction withdraws the user's own request", async () => {
    const own = await requestFrom(world.loner.id);
    signInAs(world.loner);

    const result = await withdrawRequestAction(null, form({ requestId: own.id }));

    expect(result).toEqual({ success: true });
    expect(await statusOf(own.id)).toBe("revoked");
  });

  it.each([
    ["a club-mate", () => world.athleteB],
    ["a Manager", () => world.managerB],
    ["an Admin", () => world.admin],
  ])("withdrawRequestAction does not withdraw a request of someone else, called by %s", async (_who, who) => {
    const others = await requestFrom(world.athleteA.id);
    signInAs(who());

    const result = await withdrawRequestAction(null, form({ requestId: others.id }));

    expect(result.success).toBe(false);
    expect(await statusOf(others.id)).toBe("pending");
  });

  it("answerInvitationAction accepts the user's own invitation and joins only them", async () => {
    const own = await invitationFor(world.loner.id);
    signInAs(world.loner);

    const result = await answerInvitationAction(null, form({ requestId: own.id, decision: "accept" }));

    expect(result).toEqual({ success: true });
    expect(await statusOf(own.id)).toBe("accepted");
    const members = await prisma.membership.findMany({ where: { userId: world.loner.id } });
    expect(members.map((member) => [member.orgId, member.role])).toEqual([[world.clubA.id, "athlete"]]);
  });

  it.each(["accept", "reject"])(
    "answerInvitationAction does not let anyone else %s an invitation, even the Manager who sent it",
    async (decision) => {
      const invitation = await invitationFor(world.loner.id);

      for (const other of [world.managerA, world.athleteB, world.admin]) {
        signInAs(other);
        const result = await answerInvitationAction(null, form({ requestId: invitation.id, decision }));
        expect(result.success).toBe(false);
      }

      expect(await statusOf(invitation.id)).toBe("pending");
      expect(await prisma.membership.count({ where: { userId: world.loner.id } })).toBe(0);
    },
  );

  it("withdrawRequestAction and answerInvitationAction do not mix the two kinds", async () => {
    const invitation = await invitationFor(world.loner.id);
    const request = await requestFrom(world.loner.id);
    signInAs(world.loner);

    expect((await withdrawRequestAction(null, form({ requestId: invitation.id }))).success).toBe(false);
    expect(
      (await answerInvitationAction(null, form({ requestId: request.id, decision: "accept" }))).success,
    ).toBe(false);

    expect(await statusOf(invitation.id)).toBe("pending");
    expect(await statusOf(request.id)).toBe("pending");
  });
});

describe("Permissions: session logs of someone else cannot be read through the own-data actions", () => {
  it("each Athlete reads only their own log", async () => {
    const mine = await loggedSession(world.athleteA.id, 6);
    const theirs = await loggedSession(world.otherAthleteA.id, 9);
    signInAs(world.athleteA);

    const own = await getOwnSessionLogAction(world.clubA.id, mine);
    const list = await listOwnSessionLogsAction();

    expect(own.success && own.data).toMatchObject({ athleteId: world.athleteA.id, sessionId: mine, rpe: 6 });
    expect(list.success && list.data.map((log) => log.sessionId)).toEqual([mine]);
    // Not found, the same answer as for a session that does not exist
    expect(await thrownBy(() => getOwnSessionLogAction(world.clubA.id, theirs))).toBe("404");
  });

  it.each([
    ["their Manager", () => world.managerA],
    ["an Admin", () => world.admin],
    ["a user with no club", () => world.loner],
    ["an Athlete of another club", () => world.athleteB],
  ])("%s gets nothing of the Athlete's RPE", async (_who, who) => {
    const session = await loggedSession(world.athleteA.id, 7);
    signInAs(who());

    expect(await thrownBy(() => getOwnSessionLogAction(world.clubA.id, session))).toBe("404");
    const list = await listOwnSessionLogsAction(world.clubA.id);
    expect(list.success && list.data).toEqual([]);
  });

  it("an ex-member still reads their own history", async () => {
    const session = await loggedSession(world.athleteA.id, 5);
    await prisma.membership.delete({
      where: { userId_orgId: { userId: world.athleteA.id, orgId: world.clubA.id } },
    });
    signInAs(world.athleteA);

    expect((await getOwnSessionLogAction(world.clubA.id, session)).success).toBe(true);
  });
});

describe("Permissions: settings change only the session user", () => {
  const userRow = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

  it("updateNickAction changes the nick of the session user and of nobody else", async () => {
    const before = await userRow(world.otherAthleteA.id);
    signInAs(world.athleteA);

    const result = await updateNickAction(null, form({ nick: "new-nick-a" }));

    expect(result.success).toBe(true);
    expect((await userRow(world.athleteA.id)).nick).toBe("new-nick-a");
    expect((await userRow(world.otherAthleteA.id)).nick).toBe(before.nick);
  });

  it("updatePrivacyAction changes only the session user's switches", async () => {
    signInAs(world.athleteA);

    expect((await updatePrivacyAction({ statsPublic: true })).success).toBe(true);

    expect((await userRow(world.athleteA.id)).statsPublic).toBe(true);
    for (const other of [world.otherAthleteA, world.managerA, world.admin]) {
      expect((await userRow(other.id)).statsPublic).toBe(false);
    }
  });

  it("giveHealthConsentAction and withdrawHealthConsentAction touch only the session user", async () => {
    signInAs(world.athleteA);

    expect((await giveHealthConsentAction()).success).toBe(true);
    expect((await userRow(world.athleteA.id)).healthConsentAt).not.toBeNull();
    expect((await userRow(world.otherAthleteA.id)).healthConsentAt).toBeNull();

    signInAs(world.otherAthleteA);
    expect((await giveHealthConsentAction()).success).toBe(true);
    signInAs(world.athleteA);
    expect((await withdrawHealthConsentAction()).success).toBe(true);

    expect((await userRow(world.athleteA.id)).healthConsentAt).toBeNull();
    expect((await userRow(world.otherAthleteA.id)).healthConsentAt).not.toBeNull();
  });

  it("purgeHealthDataAction erases the RPE, heart rate and Feedback of the session user and keeps everyone else's", async () => {
    const mine = await loggedSession(world.athleteA.id, 6, { avg_heart_rate_bpm: 150, max_heart_rate_bpm: 175 });
    const mineNotCompleted = await loggedSession(world.athleteA.id, null, {
      incompletion_reason: "other",
      avg_heart_rate_bpm: 120,
    });
    const theirs = await loggedSession(world.otherAthleteA.id, 9, { avg_heart_rate_bpm: 160 });
    await prisma.feedback.createMany({
      data: [world.athleteA, world.otherAthleteA].map((athlete) => ({
        athleteId: athlete.id,
        managerId: world.managerA.id,
        body: "Buen ritmo",
      })),
    });
    signInAs(world.athleteA);

    expect((await purgeHealthDataAction()).success).toBe(true);

    const healthDataOf = (sessionId: string) =>
      prisma.sessionLog.findFirstOrThrow({ where: { sessionId }, select: { rpe: true, extra: true } });
    const feedbackCountOf = (athleteId: string) => prisma.feedback.count({ where: { athleteId } });
    expect(await healthDataOf(mine)).toEqual({ rpe: null, extra: null });
    // The reason is not health data: it stays
    expect(await healthDataOf(mineNotCompleted)).toEqual({ rpe: null, extra: { incompletion_reason: "other" } });
    expect(await feedbackCountOf(world.athleteA.id)).toBe(0);
    expect(await healthDataOf(theirs)).toEqual({ rpe: 9, extra: { avg_heart_rate_bpm: 160 } });
    expect(await feedbackCountOf(world.otherAthleteA.id)).toBe(1);
  });

  // Both sign in with a password. The form also carries the other person's id, which must
  // count for nothing: the account that changes is the one of the session
  describe("email and password", () => {
    const MY_PASSWORD = "my-own-password";
    const THEIR_PASSWORD = "their-own-password";
    const credentialsOf = async (id: string) => {
      const { email, passwordHash } = await userRow(id);
      return { email, passwordHash };
    };

    beforeEach(async () => {
      const setPassword = async (user: { id: string }, password: string) =>
        prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
      await setPassword(world.athleteA, MY_PASSWORD);
      await setPassword(world.otherAthleteA, THEIR_PASSWORD);
    });

    it("updateEmailAction changes only the session user's email, whatever user id the form carries", async () => {
      const mine = await credentialsOf(world.athleteA.id);
      const theirs = await credentialsOf(world.otherAthleteA.id);
      // With the prefix, so destroyWorld still finds the account
      const email = `${PREFIX}new-email@example.com`;
      signInAs(world.athleteA);

      const result = await updateEmailAction(
        null,
        form({ email, currentPassword: MY_PASSWORD, userId: world.otherAthleteA.id }),
      );

      expect(result.success).toBe(true);
      expect(await credentialsOf(world.athleteA.id)).toEqual({ ...mine, email });
      expect(await credentialsOf(world.otherAthleteA.id)).toEqual(theirs);
    });

    it("updatePasswordAction changes only the session user's password, whatever user id the form carries", async () => {
      const mine = await credentialsOf(world.athleteA.id);
      const theirs = await credentialsOf(world.otherAthleteA.id);
      const newPassword = "my-new-password";
      signInAs(world.athleteA);

      const result = await updatePasswordAction(
        null,
        form({
          currentPassword: MY_PASSWORD,
          newPassword,
          confirmPassword: newPassword,
          userId: world.otherAthleteA.id,
        }),
      );

      expect(result.success).toBe(true);
      const { email, passwordHash } = await credentialsOf(world.athleteA.id);
      expect(email).toBe(mine.email);
      expect(await verifyPassword(newPassword, passwordHash ?? "")).toBe(true);
      expect(await credentialsOf(world.otherAthleteA.id)).toEqual(theirs);
    });

    it.each([
      [
        "updateEmailAction",
        updateEmailAction,
        { email: `${PREFIX}new-email@example.com` },
      ],
      [
        "updatePasswordAction",
        updatePasswordAction,
        { newPassword: "my-new-password", confirmPassword: "my-new-password" },
      ],
    ] as const)("%s refuses someone else's id and password, and changes nobody", async (_name, action, fields) => {
      const mine = await credentialsOf(world.athleteA.id);
      const theirs = await credentialsOf(world.otherAthleteA.id);
      signInAs(world.athleteA);

      const result = await action(
        null,
        form({ ...fields, currentPassword: THEIR_PASSWORD, userId: world.otherAthleteA.id }),
      );

      expect(result).toEqual({ success: false, error: "La contraseña actual es incorrecta" });
      expect(await credentialsOf(world.athleteA.id)).toEqual(mine);
      expect(await credentialsOf(world.otherAthleteA.id)).toEqual(theirs);
    });
  });
});

describe("Permissions: deleting an account", () => {
  it("deleteAccountAction with a wrong code deletes nobody", async () => {
    const accounts = await prisma.user.count({ where: { email: { startsWith: PREFIX } } });
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code: "000000" }));

    expect(result.success).toBe(false);
    expect(await prisma.user.count({ where: { email: { startsWith: PREFIX } } })).toBe(accounts);
  });

  it("deleteAccountAction ignores a user id sent in the form", async () => {
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code: "", userId: world.otherAthleteA.id }));

    expect(result.success).toBe(false);
    expect(await prisma.user.findUnique({ where: { id: world.otherAthleteA.id } })).not.toBeNull();
    expect(await prisma.user.findUnique({ where: { id: world.athleteA.id } })).not.toBeNull();
  });

  // The code is issued the way requestDeleteCode does, minus the email: no SMTP needed
  async function codeFor(user: { id: string }, now = new Date()): Promise<string> {
    const issued = await issueOtp(user.id, "delete_account", new PrismaOtpRepository(prisma), now);
    if (!issued.issued) throw new Error("code not issued");
    return issued.code;
  }
  const exists = async (id: string) => (await prisma.user.findUnique({ where: { id } })) !== null;

  it("deleteAccountAction with the user's own valid code deletes that account and nobody else's", async () => {
    const code = await codeFor(world.athleteA);
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code }));

    expect(result.success).toBe(true);
    expect(await exists(world.athleteA.id)).toBe(false);
    expect(await exists(world.otherAthleteA.id)).toBe(true);
    expect(await exists(world.managerA.id)).toBe(true);
  });

  it("deleteAccountAction refuses a valid code that was issued to someone else", async () => {
    const theirCode = await codeFor(world.otherAthleteA);
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code: theirCode }));

    expect(result.success).toBe(false);
    expect(await exists(world.athleteA.id)).toBe(true);
    expect(await exists(world.otherAthleteA.id)).toBe(true);
  });

  it("deleteAccountAction refuses an expired code", async () => {
    const code = await codeFor(world.athleteA, new Date(Date.now() - 3_600_000));
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code }));

    expect(result.success).toBe(false);
    expect(await exists(world.athleteA.id)).toBe(true);
  });

  it("deleteAccountAction refuses a code that was already used", async () => {
    const code = await codeFor(world.athleteA);
    await prisma.emailOtpCode.updateMany({ where: { userId: world.athleteA.id }, data: { consumedAt: new Date() } });
    signInAs(world.athleteA);

    const result = await deleteAccountAction(null, form({ code }));

    expect(result.success).toBe(false);
    expect(await exists(world.athleteA.id)).toBe(true);
  });

  it("deleteAccountAction does not delete the last Admin, even with a valid code", async () => {
    const code = await codeFor(world.admin);
    signInAs(world.admin);

    const result = await deleteAccountAction(null, form({ code }));

    expect(result).toEqual({
      success: false,
      error: expect.stringContaining("último Admin"),
    });
    expect(await exists(world.admin.id)).toBe(true);
  });

  describe("requestDeleteCodeAction", () => {
    beforeEach(() => {
      mail.sent.length = 0;
      mail.smtpConfigured = true;
    });
    const codesOf = (userId: string) =>
      prisma.emailOtpCode.count({ where: { userId, purpose: "delete_account" } });

    it("emails the code only to the session user's own address and stores one code for them", async () => {
      signInAs(world.athleteA);

      const result = await requestDeleteCodeAction();

      expect(result).toEqual({ success: true });
      expect(mail.sent).toHaveLength(1);
      expect(mail.sent[0].to).toBe(`${PREFIX}athlete-a@example.com`);
      expect(await codesOf(world.athleteA.id)).toBe(1);
      expect(await codesOf(world.otherAthleteA.id)).toBe(0);
    });

    it("the emailed code deletes the account of whoever asked for it", async () => {
      signInAs(world.athleteA);
      await requestDeleteCodeAction();
      const code = mail.sent[0].text.match(/\b\d{6}\b/)?.[0] ?? "";

      const result = await deleteAccountAction(null, form({ code }));

      expect(result.success).toBe(true);
      expect(await prisma.user.findUnique({ where: { id: world.athleteA.id } })).toBeNull();
      expect(await prisma.user.findUnique({ where: { id: world.otherAthleteA.id } })).not.toBeNull();
    });

    it("answers a second request inside the cooldown without sending another email", async () => {
      signInAs(world.athleteA);
      await requestDeleteCodeAction();

      const second = await requestDeleteCodeAction();

      expect(second.success).toBe(false);
      expect(mail.sent).toHaveLength(1);
      expect(await codesOf(world.athleteA.id)).toBe(1);
    });

    it("issues no code when SMTP is not configured", async () => {
      mail.smtpConfigured = false;
      signInAs(world.athleteA);

      const result = await requestDeleteCodeAction();

      expect(result.success).toBe(false);
      expect(mail.sent).toHaveLength(0);
      expect(await codesOf(world.athleteA.id)).toBe(0);
    });
  });
});
