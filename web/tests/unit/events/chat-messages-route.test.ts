import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/orgs/[orgId]/events/[eventId]/messages/route";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { InMemoryEventChatRepository } from "../../support/in-memory-event-chat-repository";

const repoHolder = vi.hoisted(() => ({ current: null as InMemoryEventChatRepository | null }));

vi.mock("@/lib/events/chat-repository", () => ({
  eventChatRepository: new Proxy({} as InMemoryEventChatRepository, {
    get(_target, prop) {
      const instance = repoHolder.current!;
      const value = Reflect.get(instance, prop, instance);
      return typeof value === "function" ? value.bind(instance) : value;
    },
  }),
}));

vi.mock("@/lib/permissions/require-api-org-role", () => ({
  requireApiOrgRole: vi.fn(),
}));

describe("GET /api/orgs/<orgId>/events/<eventId>/messages (#337)", () => {
  let repo: InMemoryEventChatRepository;
  let orgId: string;
  let athleteId: string;
  let eventId: string;

  function signInAs(id: string) {
    vi.mocked(requireApiOrgRole).mockResolvedValueOnce({
      user: { id, email: "athlete@club.test", nick: "Runner", roleGlobal: "user" },
      role: "athlete",
    });
  }

  // Calls the route the way Next.js does
  function get(query = "", ids = { orgId, eventId }) {
    return GET(new Request(`http://localhost/api/orgs/${ids.orgId}/events/${ids.eventId}/messages${query}`), {
      params: Promise.resolve(ids),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    repo = new InMemoryEventChatRepository();
    repoHolder.current = repo;
    orgId = randomUUID();
    athleteId = repo.addMember(orgId, "athlete", "Runner", "/api/files/runner-avatar");
    eventId = repo.addEvent(orgId);
    repo.setChatParticipant(eventId, athleteId, null);
  });

  it("checks eventChat.post and answers the messages after ?after=, with ids as strings", async () => {
    const first = await repo.postMessage(orgId, eventId, athleteId, "uno", new Date("2030-01-01T10:00:00Z"));
    const second = await repo.postMessage(orgId, eventId, athleteId, "dos", new Date("2030-01-01T10:01:00Z"));
    if (!first.ok || !second.ok) throw new Error("setup");
    signInAs(athleteId);

    const response = await get(`?after=${first.messageId}`);

    expect(requireApiOrgRole).toHaveBeenCalledWith(orgId, ORG_ROLES["eventChat.post"]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      access: "write",
      messages: [
        {
          id: second.messageId.toString(),
          authorId: athleteId,
          authorNick: "Runner",
          authorImage: "/api/files/runner-avatar",
          body: "dos",
          createdAt: "2030-01-01T10:01:00.000Z",
          deleted: false,
        },
      ],
    });
  });
  it("answers every message without ?after=", async () => {
    await repo.postMessage(orgId, eventId, athleteId, "uno", new Date());
    signInAs(athleteId);

    const body = await (await get()).json();
    expect(body.messages).toHaveLength(1);
  });
  it("passes on the Response of requireApiOrgRole (401, 403, 404)", async () => {
    vi.mocked(requireApiOrgRole).mockResolvedValueOnce(Response.json({ error: "Not Found" }, { status: 404 }));
    expect((await get()).status).toBe(404);
  });
  it("answers 403 to a member the chat is not open to", async () => {
    const outsider = repo.addMember(orgId, "athlete", null);
    signInAs(outsider);
    expect((await get()).status).toBe(403);
  });
  it("answers 404 for an unknown Event, a malformed Event id or a malformed ?after=", async () => {
    signInAs(athleteId);
    expect((await get("", { orgId, eventId: randomUUID() })).status).toBe(404);
    signInAs(athleteId);
    expect((await get("", { orgId, eventId: "not-an-id" })).status).toBe(404);
    signInAs(athleteId);
    expect((await get("?after=abc")).status).toBe(404);
  });
});
