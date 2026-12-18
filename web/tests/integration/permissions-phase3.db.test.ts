// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPendingReportsForAdmin, getReportedConversationForAdmin } from "@/lib/admin/queries";
import { getClubDashboardMetrics, getDashboardPageData } from "@/lib/analytics/dashboard-queries";
import { createEventAction, createFeedbackAction, reviewSpotAction } from "@/lib/events/actions";
import { getEventFeedback, getEventPage, getEventsPage } from "@/lib/events/queries";
import { prisma } from "@/lib/prisma";
import { createWorld, destroyWorld, signInAs, type PermissionWorld } from "../support/permission-world";

// Transversal server-side permission battery for Phase 3 routes and actions (#408 / #368).
// Uses the real database, guards and repositories; only the session is faked via signInAs.
vi.mock("@/auth", async () => (await import("../support/permission-world")).authMock);
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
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

const PREFIX = "permissions-phase3-";

let world: PermissionWorld;

beforeEach(async () => {
  world = await createWorld(PREFIX);
});

afterEach(async () => {
  const orgIds = [world.clubA.id, world.clubB.id];
  await prisma.conversation.deleteMany({
    where: {
      participants: { some: { userId: { in: [world.athleteA.id, world.otherAthleteA.id] } } },
    },
  });
  await prisma.feedback.deleteMany({ where: { event: { orgId: { in: orgIds } } } });
  await prisma.spotRequest.deleteMany({ where: { event: { orgId: { in: orgIds } } } });
  await prisma.event.deleteMany({ where: { orgId: { in: orgIds } } });
  await prisma.sessionLog.deleteMany({ where: { session: { orgId: { in: orgIds } } } });
  await prisma.trainingSession.deleteMany({ where: { orgId: { in: orgIds } } });
  const actorIds = [
    world.admin.id,
    world.managerA.id,
    world.athleteA.id,
    world.otherAthleteA.id,
    world.managerB.id,
    world.athleteB.id,
    world.blockedAthleteA.id,
    world.loner.id,
  ];
  // AuditLog has no foreign key to User, so destroyWorld does not remove its rows
  await prisma.auditLog.deleteMany({ where: { actorId: { in: actorIds } } });
  await destroyWorld(PREFIX);
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function thrownBy(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return "nothing thrown";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("Permissions Phase 3 (#408): unauthenticated and blocked baseline", () => {
  it("redirects signed-out and blocked callers before reading or writing Phase 3 data", async () => {
    const eventInput = {
      title: "X",
      location: "Y",
      startsAt: "2026-12-20T09:00",
      sessionId: "",
    };

    signInAs(null);
    expect(await thrownBy(() => getDashboardPageData({}))).toBe("redirect /auth/signed-out");
    expect(await thrownBy(() => getEventsPage())).toBe("redirect /auth/signed-out");
    expect(await thrownBy(() => createEventAction(world.clubA.id, eventInput))).toBe(
      "redirect /auth/signed-out",
    );
    expect(await thrownBy(() => getPendingReportsForAdmin())).toBe("redirect /auth/signed-out");

    signInAs(world.blockedAthleteA);
    expect(await thrownBy(() => getDashboardPageData({}))).toBe(
      "redirect /auth/signed-out?reason=blocked",
    );
    expect(await thrownBy(() => getEventsPage())).toBe("redirect /auth/signed-out?reason=blocked");
    expect(await thrownBy(() => createEventAction(world.clubA.id, eventInput))).toBe(
      "redirect /auth/signed-out?reason=blocked",
    );
    expect(await thrownBy(() => getPendingReportsForAdmin())).toBe(
      "redirect /auth/signed-out?reason=blocked",
    );
  });
});

describe("Permissions Phase 3 (#408): /dashboard (#328)", () => {
  it("Admin receives status admin on getDashboardPageData and 403 on getClubDashboardMetrics", async () => {
    signInAs(world.admin);

    await expect(getDashboardPageData({})).resolves.toEqual({ status: "admin" });
    expect(await thrownBy(() => getClubDashboardMetrics(world.clubA.id))).toBe("403");
  });

  it("refuses cross-club and non-member callers with 404 and writes 0 AuditLog rows", async () => {
    signInAs(world.managerB);
    expect(await thrownBy(() => getClubDashboardMetrics(world.clubA.id))).toBe("404");

    signInAs(world.loner);
    expect(await thrownBy(() => getClubDashboardMetrics(world.clubA.id))).toBe("404");

    signInAs(world.athleteA);
    expect(
      await thrownBy(() =>
        getClubDashboardMetrics(world.clubA.id, { athleteId: world.otherAthleteA.id }),
      ),
    ).toBe("404");

    const auditCount = await prisma.auditLog.count({
      where: { actorId: { in: [world.managerB.id, world.loner.id, world.athleteA.id] } },
    });
    expect(auditCount).toBe(0);
  });

  it("Manager reading consented Athlete RPE writes AuditLog without storing RPE value; unconsented Athlete hides RPE", async () => {
    const now = new Date();
    await prisma.user.update({
      where: { id: world.athleteA.id },
      data: { healthConsentAt: now, healthConsentVersion: 1 },
    });
    await prisma.user.update({
      where: { id: world.otherAthleteA.id },
      data: { healthConsentAt: null, healthConsentVersion: null },
    });

    const sessionA = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: now,
        athleteId: world.athleteA.id,
      },
    });
    const sessionOther = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "free",
        sessionType: "rodaje",
        scheduledAt: now,
        athleteId: world.otherAthleteA.id,
      },
    });
    await prisma.sessionLog.createMany({
      data: [
        {
          sessionId: sessionA.id,
          athleteId: world.athleteA.id,
          completed: true,
          distanceM: 10000,
          rpe: 7,
          performedAt: now,
        },
        {
          sessionId: sessionOther.id,
          athleteId: world.otherAthleteA.id,
          completed: true,
          distanceM: 8000,
          rpe: 9,
          performedAt: now,
        },
      ],
    });

    signInAs(world.managerA);
    const consented = await getClubDashboardMetrics(world.clubA.id, { athleteId: world.athleteA.id });
    expect(consented.role).toBe("manager");
    if (consented.role !== "manager" || !consented.evolution) {
      throw new Error("Expected manager dashboard metrics with evolution");
    }
    expect(consented.hasHealthConsent).toBe(true);
    expect(consented.evolution.currentWeek.averageRpe).toBe(7);

    const unconsented = await getClubDashboardMetrics(world.clubA.id, {
      athleteId: world.otherAthleteA.id,
    });
    expect(unconsented.role).toBe("manager");
    if (unconsented.role !== "manager" || !unconsented.evolution) {
      throw new Error("Expected manager dashboard metrics with evolution");
    }
    expect(unconsented.hasHealthConsent).toBe(false);
    expect(unconsented.evolution.currentWeek.averageRpe).toBeNull();

    const logs = await prisma.auditLog.findMany({
      where: { actorId: world.managerA.id, resource: "session_log" },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorRole).toBe("manager");
    expect(logs[0]?.action).toBe("read");
    expect(logs[0]?.subjectId).toBe(world.athleteA.id);
    expect(logs[0]?.resourceId).toBeNull();
  });
});

describe("Permissions Phase 3 (#408): Events, SpotRequests & Feedback (#327)", () => {
  it("Admin cannot create/moderate Events or read Feedback, and getEventPage hides attendees and feedback", async () => {
    const past = new Date(Date.now() - 3600_000);
    const session = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: past,
      },
    });
    const event = await prisma.event.create({
      data: {
        orgId: world.clubA.id,
        sessionId: session.id,
        title: "Rodaje privado",
        location: "Retiro",
        startsAt: past,
        createdBy: world.managerA.id,
      },
    });
    await prisma.spotRequest.create({
      data: {
        eventId: event.id,
        userId: world.athleteA.id,
        status: "approved",
      },
    });

    signInAs(world.admin);
    expect(
      await thrownBy(() =>
        createEventAction(world.clubA.id, {
          title: "X",
          location: "Y",
          startsAt: "2026-12-20T09:00",
          sessionId: "",
        }),
      ),
    ).toBe("404");
    expect(
      await thrownBy(() =>
        reviewSpotAction({ eventId: event.id, athleteId: world.athleteA.id, action: "expel" }),
      ),
    ).toBe("404");
    expect(
      await thrownBy(() =>
        createFeedbackAction({ eventId: event.id, athleteId: world.athleteA.id, body: "Bien" }),
      ),
    ).toBe("404");
    expect(await thrownBy(() => getEventFeedback(event.id))).toBe("404");

    const adminView = await getEventPage(event.id);
    expect(adminView.role).toBe("admin");
    expect("feedback" in adminView).toBe(false);
    expect("spotRequests" in adminView.event).toBe(false);

    signInAs(world.athleteA);
    expect(
      await thrownBy(() =>
        createEventAction(world.clubA.id, {
          title: "X",
          location: "Y",
          startsAt: "2026-12-20T09:00",
          sessionId: "",
        }),
      ),
    ).toBe("403");
    expect(
      await thrownBy(() =>
        reviewSpotAction({ eventId: event.id, athleteId: world.athleteA.id, action: "expel" }),
      ),
    ).toBe("403");
    expect(
      await thrownBy(() =>
        createFeedbackAction({ eventId: event.id, athleteId: world.athleteA.id, body: "Bien" }),
      ),
    ).toBe("403");

    signInAs(world.managerB);
    expect(
      await thrownBy(() =>
        createEventAction(world.clubA.id, {
          title: "X",
          location: "Y",
          startsAt: "2026-12-20T09:00",
          sessionId: "",
        }),
      ),
    ).toBe("404");
    expect(
      await thrownBy(() =>
        reviewSpotAction({ eventId: event.id, athleteId: world.athleteA.id, action: "expel" }),
      ),
    ).toBe("404");
    expect(
      await thrownBy(() =>
        createFeedbackAction({ eventId: event.id, athleteId: world.athleteA.id, body: "Bien" }),
      ),
    ).toBe("404");
  });

  it("Feedback is visible only to author and recipient Athlete, and getEventPage rejects cross-club Athletes with 404", async () => {
    const past = new Date(Date.now() - 3600_000);
    await prisma.user.updateMany({
      where: { id: { in: [world.athleteA.id, world.otherAthleteA.id] } },
      data: { healthConsentAt: past, healthConsentVersion: 1 },
    });

    const session = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: past,
      },
    });
    const event = await prisma.event.create({
      data: {
        orgId: world.clubA.id,
        sessionId: session.id,
        title: "Series martes",
        location: "Pista",
        startsAt: past,
        createdBy: world.managerA.id,
      },
    });
    await prisma.spotRequest.createMany({
      data: [
        {
          eventId: event.id,
          userId: world.athleteA.id,
          status: "approved",
        },
        {
          eventId: event.id,
          userId: world.otherAthleteA.id,
          status: "approved",
        },
      ],
    });
    await prisma.feedback.create({
      data: {
        eventId: event.id,
        athleteId: world.athleteA.id,
        managerId: world.managerA.id,
        body: "Buen ritmo en series",
      },
    });

    signInAs(world.athleteA);
    const ownView = await getEventPage(event.id);
    expect(ownView.role).toBe("athlete");
    if (ownView.role !== "athlete" || ownView.feedback.role !== "athlete") {
      throw new Error("Expected athlete event view with athlete feedback");
    }
    expect("spotRequests" in ownView.event).toBe(false);
    expect(ownView.feedback.feedback).toHaveLength(1);
    expect(ownView.feedback.feedback[0]?.body).toBe("Buen ritmo en series");

    signInAs(world.otherAthleteA);
    const otherView = await getEventPage(event.id);
    expect(otherView.role).toBe("athlete");
    if (otherView.role !== "athlete" || otherView.feedback.role !== "athlete") {
      throw new Error("Expected athlete event view with athlete feedback");
    }
    expect(otherView.feedback.feedback).toHaveLength(0);

    signInAs(world.athleteB);
    expect(await thrownBy(() => getEventPage(event.id))).toBe("404");
  });

  it("createFeedbackAction refuses when Athlete lacks healthConsentAt and succeeds once granted", async () => {
    const past = new Date(Date.now() - 3600_000);
    await prisma.user.update({
      where: { id: world.otherAthleteA.id },
      data: { healthConsentAt: null, healthConsentVersion: null },
    });
    const session = await prisma.trainingSession.create({
      data: {
        orgId: world.clubA.id,
        origin: "template",
        sessionType: "rodaje",
        scheduledAt: past,
      },
    });
    const event = await prisma.event.create({
      data: {
        orgId: world.clubA.id,
        sessionId: session.id,
        title: "Rodaje sin consentimiento",
        location: "Retiro",
        startsAt: past,
        createdBy: world.managerA.id,
      },
    });
    await prisma.spotRequest.create({
      data: {
        eventId: event.id,
        userId: world.otherAthleteA.id,
        status: "approved",
      },
    });

    signInAs(world.managerA);
    const refused = await createFeedbackAction({
      eventId: event.id,
      athleteId: world.otherAthleteA.id,
      body: "No debería guardarse",
    });
    expect(refused.success).toBe(false);
    expect(await prisma.feedback.count({ where: { eventId: event.id } })).toBe(0);

    // Positive control: granting healthConsentAt to the same Athlete unlocks Feedback creation
    await prisma.user.update({
      where: { id: world.otherAthleteA.id },
      data: { healthConsentAt: past, healthConsentVersion: 1 },
    });
    const allowed = await createFeedbackAction({
      eventId: event.id,
      athleteId: world.otherAthleteA.id,
      body: "Ahora sí puede guardarse",
    });
    expect(allowed.success).toBe(true);
    expect(await prisma.feedback.count({ where: { eventId: event.id } })).toBe(1);
  });
});

describe("Permissions Phase 3 (#408): Admin DM isolation (#154 / #341)", () => {
  it("Admin cannot read an unreported DM conversation and writes 0 AuditLog rows", async () => {
    const dm = await prisma.conversation.create({
      data: {
        kind: "dm",
        participants: {
          create: [{ userId: world.athleteA.id }, { userId: world.otherAthleteA.id }],
        },
      },
    });
    const message = await prisma.message.create({
      data: {
        conversationId: dm.id,
        authorId: world.athleteA.id,
        body: "Mensaje privado sin denuncia",
      },
    });

    signInAs(world.admin);
    expect(await getPendingReportsForAdmin()).toEqual([]);
    expect(await getReportedConversationForAdmin(message.id.toString())).toBeNull();
    expect(await prisma.auditLog.count({ where: { actorId: world.admin.id } })).toBe(0);
  });

  it("refuses non-Admin callers on Admin message report queries", async () => {
    signInAs(world.managerA);
    expect(await thrownBy(() => getPendingReportsForAdmin())).toBe("404");

    signInAs(world.athleteA);
    expect(await thrownBy(() => getReportedConversationForAdmin("1"))).toBe("404");
  });
});
