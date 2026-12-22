import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/permissions/require-auth";
import { postDmMessageAction } from "@/lib/social/dm-actions";
import { InMemoryDmRepository } from "../../support/in-memory-dm-repository";

// The action uses dmRepository; each test puts a fresh in-memory one behind it
const repoHolder = vi.hoisted(() => ({ current: null as InMemoryDmRepository | null }));

vi.mock("@/lib/social/prisma-dm-repository", () => ({
  dmRepository: {
    postMessage: (conversationId: string, authorId: string, body: string, now: Date) =>
      repoHolder.current!.postMessage(conversationId, authorId, body, now),
  },
}));

vi.mock("@/lib/permissions/require-auth", () => ({
  requireAuth: vi.fn(),
}));

class NextNavigationSignal extends Error {}

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NextNavigationSignal("NEXT_NOT_FOUND");
  }),
}));

describe("postDmMessageAction (#155)", () => {
  let repo: InMemoryDmRepository;
  let ana: string;
  let bea: string;
  let dmId: string;

  function signInAs(id: string) {
    vi.mocked(requireAuth).mockResolvedValueOnce({ id, email: "ana@example.test", nick: "Ana", roleGlobal: "user" });
  }

  async function bodiesSeenBy(userId: string) {
    const read = await repo.listMessages(dmId, userId, null);
    return read.ok ? read.messages.map((message) => message.body) : read.reason;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    repo = new InMemoryDmRepository();
    repoHolder.current = repo;
    ana = repo.addUser("Ana");
    bea = repo.addUser("Bea");
    repo.addAcceptedContact(ana, bea);
    dmId = repo.createConversation("dm", [ana, bea]);
  });

  it("posts the trimmed message and returns its id as a string", async () => {
    signInAs(ana);

    const result = await postDmMessageAction({ conversationId: dmId, body: "  hola  " });

    expect(result).toEqual({ success: true, data: { messageId: expect.stringMatching(/^\d+$/) } });
    expect(await bodiesSeenBy(bea)).toEqual(["hola"]);
  });

  it("answers the form with an error for an empty or too long message, and posts nothing", async () => {
    signInAs(ana);
    expect(await postDmMessageAction({ conversationId: dmId, body: "   " })).toEqual({
      success: false,
      error: "El mensaje no puede estar vacío",
    });
    signInAs(ana);
    expect(await postDmMessageAction({ conversationId: dmId, body: "a".repeat(2001) })).toEqual({
      success: false,
      error: "El mensaje no puede superar los 2000 caracteres",
    });
    expect(await bodiesSeenBy(ana)).toEqual([]);
  });

  it("is a 404 for a malformed DM id or someone who is not one of the two", async () => {
    signInAs(ana);
    await expect(postDmMessageAction({ conversationId: "not-a-uuid", body: "hola" })).rejects.toThrow("NEXT_NOT_FOUND");
    const outsider = repo.addUser("Eve");
    signInAs(outsider);
    await expect(postDmMessageAction({ conversationId: dmId, body: "hola" })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(notFound).toHaveBeenCalledTimes(2);
    expect(await bodiesSeenBy(ana)).toEqual([]);
  });

  it("tells who is no longer a Contact, keeps the chat, and posts nothing", async () => {
    repo.setRemovedAt(dmId, bea, new Date("2030-01-01T10:00:00.000Z"));
    signInAs(bea);

    expect(await postDmMessageAction({ conversationId: dmId, body: "hola" })).toEqual({
      success: false,
      error: "No eres contacto de este usuario",
    });
    expect(await bodiesSeenBy(bea)).toEqual([]);
  });
});
