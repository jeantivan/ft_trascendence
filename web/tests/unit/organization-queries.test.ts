import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAdminClubWorkspace,
  getCatalog,
  getClubGroupPeople,
  getClubGroups,
  getClubProfileMembers,
  getManagerClubData,
  getMemberClubProfile,
  getMyClubs,
  getMyMembershipRequests,
  getOrganizationPage,
  userHasClub,
} from "@/lib/org/queries";
import { OrganizationNotFoundError } from "@/lib/org/organization-service";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { requireAdmin } from "@/lib/permissions/require-admin";
import { requireAuth } from "@/lib/permissions/require-auth";
import { requireOrgRole } from "@/lib/permissions/require-org-role";

const listCatalog = vi.hoisted(() => vi.fn());
const getOrganization = vi.hoisted(() => vi.fn());
const listUserRequests = vi.hoisted(() => vi.fn());
const hasClub = vi.hoisted(() => vi.fn());
const listUserClubs = vi.hoisted(() => vi.fn());
const listClubMembersAndPending = vi.hoisted(() => vi.fn());
const listAdminClubsAndCandidates = vi.hoisted(() => vi.fn());
const listGroups = vi.hoisted(() => vi.fn());
const listClubGroupPeople = vi.hoisted(() => vi.fn());
const listClubProfileMembers = vi.hoisted(() => vi.fn());
const getClubProfile = vi.hoisted(() => vi.fn());

// The real "server-only" throws outside a server bundle, as in Vitest: replaced by an empty module
vi.mock("server-only", () => ({}));
vi.mock("@/lib/permissions/require-admin", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/permissions/require-auth", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/permissions/require-org-role", () => ({ requireOrgRole: vi.fn() }));
vi.mock("@/lib/org/manager-club-queries", () => ({ listClubMembersAndPending, listClubGroupPeople }));
vi.mock("@/lib/org/admin-club-queries", () => ({ listAdminClubsAndCandidates }));
vi.mock("@/lib/org/club-profile-queries", () => ({ listClubProfileMembers, getClubProfile }));
vi.mock("@/lib/org/group-service", () => ({
  GroupService: class {
    listGroups = listGroups;
  },
}));
// Like Next's notFound(), which throws to stop rendering; here any thrown error stands for it
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NotFoundSignal();
  }),
}));
// Real error classes, fake service: these tests check the permission call, what is returned and
// that a rejection stops before the service. The real 404/403/redirect of Next is not run here
vi.mock("@/lib/org/organization-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org/organization-service")>()),
  OrganizationService: class {
    listCatalog = listCatalog;
    getOrganization = getOrganization;
    listUserRequests = listUserRequests;
    hasClub = hasClub;
    listUserClubs = listUserClubs;
  },
}));

class RejectionSignal extends Error {}
class NotFoundSignal extends Error {}

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER = { id: "user-from-session", email: "u@b.c", nick: "Uno", roleGlobal: "user" as const };
const CLUB = { id: ORG_ID, name: "Club de prueba", description: "Salimos los martes", timezone: "Europe/Madrid" };

describe("getCatalog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks the session and returns what the service lists", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    const catalog = [{ id: ORG_ID, name: CLUB.name, description: CLUB.description, memberCount: 3 }];
    listCatalog.mockResolvedValue(catalog);

    await expect(getCatalog()).resolves.toBe(catalog);

    expect(requireAuth).toHaveBeenCalledTimes(1);
  });

  it("propagates the rejection of requireAuth and does not call the service", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RejectionSignal());

    await expect(getCatalog()).rejects.toBeInstanceOf(RejectionSignal);

    expect(listCatalog).not.toHaveBeenCalled();
  });
});

describe("getOrganizationPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks the read permission of the club and returns what the service gives", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    getOrganization.mockResolvedValue(CLUB);

    await expect(getOrganizationPage(ORG_ID)).resolves.toBe(CLUB);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["organization.read"]);
    expect(getOrganization).toHaveBeenCalledWith(ORG_ID);
  });

  it("propagates the rejection of requireOrgRole and does not call the service", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getOrganizationPage(ORG_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(getOrganization).not.toHaveBeenCalled();
  });

  it("ends in notFound when the club disappears after the permission check", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    getOrganization.mockRejectedValue(new OrganizationNotFoundError());

    await expect(getOrganizationPage(ORG_ID)).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("propagates an unexpected error instead of hiding it", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    const unexpected = new Error("connection lost");
    getOrganization.mockRejectedValue(unexpected);

    await expect(getOrganizationPage(ORG_ID)).rejects.toBe(unexpected);
  });
});

describe("getMyMembershipRequests", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const row = (id: string, kind: "invite" | "request", status: "pending" | "rejected") => ({
    id,
    orgId: ORG_ID,
    orgName: CLUB.name,
    kind,
    status,
    createdAt: new Date("2026-11-24T10:00:00Z"),
  });

  it("asks for the session user's rows and splits pending invitations from sent requests", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    const invitation = row("a", "invite", "pending");
    const answeredInvitation = row("b", "invite", "rejected");
    const pending = row("c", "request", "pending");
    const rejected = row("d", "request", "rejected");
    listUserRequests.mockResolvedValue([invitation, answeredInvitation, pending, rejected]);

    await expect(getMyMembershipRequests()).resolves.toEqual({
      invitations: [invitation],
      sentRequests: [pending, rejected],
    });

    expect(listUserRequests).toHaveBeenCalledWith(USER.id);
  });

  it("propagates the rejection of requireAuth and does not call the service", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RejectionSignal());

    await expect(getMyMembershipRequests()).rejects.toBeInstanceOf(RejectionSignal);

    expect(listUserRequests).not.toHaveBeenCalled();
  });
});

describe("userHasClub", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("asks the service about the session user", async () => {
    vi.mocked(requireAuth).mockResolvedValue(USER);
    hasClub.mockResolvedValue(true);

    await expect(userHasClub()).resolves.toBe(true);

    expect(hasClub).toHaveBeenCalledWith(USER.id);
  });

  it("propagates the rejection of requireAuth and does not call the service", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RejectionSignal());

    await expect(userHasClub()).rejects.toBeInstanceOf(RejectionSignal);

    expect(hasClub).not.toHaveBeenCalled();
  });
});

describe("getMyClubs", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("asks the service for the session user's clubs", async () => {
    const clubs = [{ orgId: ORG_ID, name: "Club de prueba", role: "manager", isLastManager: true }];
    vi.mocked(requireAuth).mockResolvedValue(USER);
    listUserClubs.mockResolvedValue(clubs);

    await expect(getMyClubs()).resolves.toEqual(clubs);

    expect(listUserClubs).toHaveBeenCalledWith(USER.id);
  });

  it("propagates the rejection of requireAuth and does not call the service", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RejectionSignal());

    await expect(getMyClubs()).rejects.toBeInstanceOf(RejectionSignal);

    expect(listUserClubs).not.toHaveBeenCalled();
  });
});

describe("getManagerClubData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks member.read and returns members and pending rows for the club", async () => {
    const data = { members: [], pendingRequests: [], pendingInvitations: [] };
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    listClubMembersAndPending.mockResolvedValue(data);

    await expect(getManagerClubData(ORG_ID)).resolves.toBe(data);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["member.read"]);
    expect(listClubMembersAndPending).toHaveBeenCalledWith(ORG_ID);
  });

  it("propagates the rejection of requireOrgRole and does not query the database", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getManagerClubData(ORG_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(listClubMembersAndPending).not.toHaveBeenCalled();
  });
});

describe("getClubGroups", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks group.read and returns what the service lets the role see", async () => {
    const groups = [{ id: "g-1", orgId: ORG_ID, name: "Rápidos", level: "Avanzado", objective: "10K", memberCount: 2 }];
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    listGroups.mockResolvedValue(groups);

    await expect(getClubGroups(ORG_ID)).resolves.toBe(groups);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["group.read"]);
    expect(listGroups).toHaveBeenCalledWith(ORG_ID);
  });

  it("propagates the rejection of requireOrgRole and does not query the Groups", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getClubGroups(ORG_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(listGroups).not.toHaveBeenCalled();
  });
});

describe("getClubGroupPeople", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks group.write and returns the names of members and Athletes", async () => {
    const people = { membersByGroup: {}, athletes: [] };
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "manager" });
    listClubGroupPeople.mockResolvedValue(people);

    await expect(getClubGroupPeople(ORG_ID)).resolves.toBe(people);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["group.write"]);
    expect(listClubGroupPeople).toHaveBeenCalledWith(ORG_ID);
  });

  it("propagates the rejection of requireOrgRole and does not query the database", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getClubGroupPeople(ORG_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(listClubGroupPeople).not.toHaveBeenCalled();
  });
});

describe("getAdminClubWorkspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks requireAdmin and returns clubs with managers and eligible candidates", async () => {
    const workspace = { clubs: [], candidates: [] };
    vi.mocked(requireAdmin).mockResolvedValue({ ...USER, roleGlobal: "admin" });
    listAdminClubsAndCandidates.mockResolvedValue(workspace);

    await expect(getAdminClubWorkspace()).resolves.toBe(workspace);

    expect(requireAdmin).toHaveBeenCalledTimes(1);
    expect(listAdminClubsAndCandidates).toHaveBeenCalledTimes(1);
  });

  it("propagates the rejection of requireAdmin and does not query the database", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new RejectionSignal());

    await expect(getAdminClubWorkspace()).rejects.toBeInstanceOf(RejectionSignal);

    expect(listAdminClubsAndCandidates).not.toHaveBeenCalled();
  });
});

describe("getClubProfileMembers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("checks clubProfile.read and returns the members of the club", async () => {
    const members = [{ id: USER.id, nick: USER.nick, image: null, role: "athlete", joinedAt: new Date() }];
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    listClubProfileMembers.mockResolvedValue(members);

    await expect(getClubProfileMembers(ORG_ID)).resolves.toBe(members);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["clubProfile.read"]);
    expect(listClubProfileMembers).toHaveBeenCalledWith(ORG_ID);
  });

  it("propagates the rejection of requireOrgRole and does not query the database", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getClubProfileMembers(ORG_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(listClubProfileMembers).not.toHaveBeenCalled();
  });
});

describe("getMemberClubProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const TARGET_ID = "target-user";

  it("checks clubProfile.read and passes the session user as the viewer", async () => {
    const profile = { id: TARGET_ID, nick: "Dos", stats: null };
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    getClubProfile.mockResolvedValue(profile);

    await expect(getMemberClubProfile(ORG_ID, TARGET_ID)).resolves.toBe(profile);

    expect(requireOrgRole).toHaveBeenCalledWith(ORG_ID, ORG_ROLES["clubProfile.read"]);
    expect(getClubProfile).toHaveBeenCalledWith(ORG_ID, TARGET_ID, USER.id);
  });

  it("ends in notFound when the target is not a member of the club", async () => {
    vi.mocked(requireOrgRole).mockResolvedValue({ user: USER, role: "athlete" });
    getClubProfile.mockResolvedValue(null);

    await expect(getMemberClubProfile(ORG_ID, TARGET_ID)).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("propagates the rejection of requireOrgRole and does not query the database", async () => {
    vi.mocked(requireOrgRole).mockRejectedValue(new RejectionSignal());

    await expect(getMemberClubProfile(ORG_ID, TARGET_ID)).rejects.toBeInstanceOf(RejectionSignal);

    expect(getClubProfile).not.toHaveBeenCalled();
  });
});
