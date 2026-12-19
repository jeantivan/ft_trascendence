import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/dms/[conversationId]/messages/route";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { InMemoryDmRepository } from "../../support/in-memory-dm-repository";

// The route uses dmRepository; each test puts a fresh in-memory one behind it
const repoHolder = vi.hoisted(() => ({ current: null as InMemoryDmRepository | null }));

vi.mock("@/lib/social/prisma-dm-repository", () => ({
  dmRepository: {
    listMessages: (conversationId: string, userId: string, afterId: bigint | null) =>
      repoHolder.current!.listMessages(conversationId, userId, afterId),
  },
}));

vi.mock("@/lib/permissions/require-api-auth", () => ({
  requireApiAuth: vi.fn(),
}));

describe("GET /api/dms/<conversationId>/messages (#155)", () => {
  let repo: InMemoryDmRepository;
  let ana: string;
  let bea: string;
  let dmId: string;

  function signInAs(id: string) {
    vi.mocked(requireApiAuth).mockResolvedValueOnce({
      id,
      email: "ana@example.test",
      nick: "Ana",
      roleGlobal: "user",
    });
  }

  // Calls the route the way Next.js does
  function get(query = "", conversationId = dmId) {
    return GET(new Request(`http://localhost/api/dms/${conversationId}/messages${query}`), {
      params: Promise.resolve({ conversationId }),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    repo = new InMemoryDmRepository();
    repoHolder.current = repo;
    ana = repo.addUser("Ana");
    bea = repo.addUser("Bea", "/api/files/bea-avatar");
    repo.addAcceptedContact(ana, bea);
    dmId = repo.createConversation("dm", [ana, bea]);
  });

  it("answers the messages after ?after=, with ids as strings", async () => {
    const first = repo.addMessage(dmId, ana, "uno");
    const second = repo.addMessage(dmId, bea, "dos");
    signInAs(ana);

    const response = await get(`?after=${first}`);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.access).toBe("write");
    expect(body.messages).toEqual([
      expect.objectContaining({ id: second.toString(), authorId: bea, authorNick: "Bea", authorImage: "/api/files/bea-avatar", body: "dos", deleted: false }),
    ]);
  });

  it("passes on the 401 of requireApiAuth (no session or blocked)", async () => {
    vi.mocked(requireApiAuth).mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }));

    expect((await get()).status).toBe(401);
  });

  it("answers 404 to someone who is not one of the two", async () => {
    signInAs(repo.addUser("Otro"));

    expect((await get()).status).toBe(404);
  });

  it("answers 404 to an id that is not a uuid", async () => {
    signInAs(ana);

    expect((await get("", "not-a-uuid")).status).toBe(404);
  });

  it("answers 404 to an ?after that is not a message id", async () => {
    signInAs(ana);

    expect((await get("?after=abc")).status).toBe(404);
  });
});
