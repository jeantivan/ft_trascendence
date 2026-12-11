import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forbidden, notFound } from "next/navigation";
import { requireOrgRole } from "@/lib/permissions/require-org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";
import { deleteEventMessageAction, postEventMessageAction } from "@/lib/events/chat-actions";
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

vi.mock("@/lib/permissions/require-org-role", () => ({
  requireOrgRole: vi.fn(),
}));

class NextNavigationSignal extends Error {}

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new NextNavigationSignal("NEXT_NOT_FOUND");
  }),
  forbidden: vi.fn(() => {
    throw new NextNavigationSignal("NEXT_FORBIDDEN");
  }),
}));

describe("Event chat Server Actions (#337)", () => {
  let repo: InMemoryEventChatRepository;
  let orgId: string;
  let managerId: string;
  let athleteId: string;
  let eventId: string;

  function signInAs(id: string, role: "manager" | "athlete") {
    vi.mocked(requireOrgRole).mockResolvedValueOnce({
      user: { id, email: `${role}@club.test`, nick: role, roleGlobal: "user" },
      role,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    repo = new InMemoryEventChatRepository();
    repoHolder.current = repo;
    orgId = randomUUID();
    managerId = repo.addMember(orgId, "manager", "Coach");
    athleteId = repo.addMember(orgId, "athlete", "Runner");
    eventId = repo.addEvent(orgId);
    repo.setChatParticipant(eventId, athleteId, null);
  });

  describe("postEventMessageAction", () => {
    it("checks eventChat.post and posts the trimmed message", async () => {
      signInAs(athleteId, "athlete");

      const result = await postEventMessageAction(orgId, { eventId, body: "  Llego tarde  " });

      expect(requireOrgRole).toHaveBeenCalledWith(orgId, ORG_ROLES["eventChat.post"]);
      expect(result).toEqual({ success: true, data: { messageId: expect.any(String) } });
      const read = await repo.listMessages(orgId, eventId, athleteId, null);
      expect(read.ok && read.messages.map((message) => message.body)).toEqual(["Llego tarde"]);
    });
    it("answers the form with an error for an empty or too long message, and posts nothing", async () => {
      signInAs(athleteId, "athlete");
      expect(await postEventMessageAction(orgId, { eventId, body: "   " })).toEqual({
        success: false,
        error: "El mensaje no puede estar vacío",
      });
      signInAs(athleteId, "athlete");
      expect(await postEventMessageAction(orgId, { eventId, body: "a".repeat(2001) })).toEqual({
        success: false,
        error: "El mensaje no puede superar los 2000 caracteres",
      });
      const read = await repo.listMessages(orgId, eventId, athleteId, null);
      expect(read.ok && read.messages).toEqual([]);
    });
    it("explains why a cancelled Event or a withdrawn Athlete cannot post", async () => {
      repo.setChatParticipant(eventId, athleteId, new Date());
      signInAs(athleteId, "athlete");
      expect(await postEventMessageAction(orgId, { eventId, body: "Hola" })).toEqual({
        success: false,
        error: "Ya no estás en este Event: puedes leer el chat, pero no escribir",
      });

      repo.cancelEvent(eventId);
      signInAs(managerId, "manager");
      expect(await postEventMessageAction(orgId, { eventId, body: "Hola" })).toEqual({
        success: false,
        error: "El Event está cancelado: su chat es de solo lectura",
      });
    });
    it("answers 403 to a member who was never admitted", async () => {
      const outsider = repo.addMember(orgId, "athlete", null);
      signInAs(outsider, "athlete");

      await expect(postEventMessageAction(orgId, { eventId, body: "Hola" })).rejects.toThrow("NEXT_FORBIDDEN");
      expect(forbidden).toHaveBeenCalled();
    });
    it("answers 404 for an unknown Event or a malformed id", async () => {
      signInAs(managerId, "manager");
      await expect(postEventMessageAction(orgId, { eventId: randomUUID(), body: "Hola" })).rejects.toThrow(
        "NEXT_NOT_FOUND",
      );
      signInAs(managerId, "manager");
      await expect(postEventMessageAction(orgId, { eventId: "not-an-id", body: "Hola" })).rejects.toThrow(
        "NEXT_NOT_FOUND",
      );
      expect(notFound).toHaveBeenCalledTimes(2);
    });
  });

  describe("deleteEventMessageAction", () => {
    async function postAsAthlete(body: string): Promise<string> {
      const posted = await repo.postMessage(orgId, eventId, athleteId, body, new Date());
      if (!posted.ok) throw new Error(posted.reason);
      return posted.messageId.toString();
    }

    it("checks eventChat.moderate and deletes the message", async () => {
      const messageId = await postAsAthlete("Texto ofensivo");
      signInAs(managerId, "manager");

      const result = await deleteEventMessageAction(orgId, { eventId, messageId });

      expect(requireOrgRole).toHaveBeenCalledWith(orgId, ORG_ROLES["eventChat.moderate"]);
      expect(result).toEqual({ success: true, data: { changed: true } });
      const read = await repo.listMessages(orgId, eventId, athleteId, null);
      expect(read.ok && read.messages[0]).toMatchObject({ body: null, deleted: true });
    });
    it("answers 403 when the repository finds the actor is not a Manager", async () => {
      const messageId = await postAsAthlete("Hola");
      // requireOrgRole would stop an Athlete first; this is a role that changed meanwhile
      signInAs(athleteId, "manager");

      await expect(deleteEventMessageAction(orgId, { eventId, messageId })).rejects.toThrow("NEXT_FORBIDDEN");
    });
    it("answers 404 for an unknown or malformed message id", async () => {
      signInAs(managerId, "manager");
      await expect(deleteEventMessageAction(orgId, { eventId, messageId: "999" })).rejects.toThrow("NEXT_NOT_FOUND");
      signInAs(managerId, "manager");
      await expect(deleteEventMessageAction(orgId, { eventId, messageId: "abc" })).rejects.toThrow("NEXT_NOT_FOUND");
    });
  });
});
