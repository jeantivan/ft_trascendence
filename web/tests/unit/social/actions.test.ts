import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAuth } from "@/lib/permissions/require-auth";
import {
  acceptContactAction,
  cancelContactAction,
  deleteContactAction,
  rejectContactAction,
  requestContactAction,
} from "@/lib/social/actions";
import {
  ContactAlreadyExistsError,
  ContactForbiddenError,
  ContactNotFoundError,
} from "@/lib/social/errors";

// A fake service: these tests check what the action passes and what it does
// with the answer. The rules themselves are contact-service.test.ts's job
const request = vi.hoisted(() => vi.fn());
const accept = vi.hoisted(() => vi.fn());
const reject = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() => vi.fn());
const forbidden = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ notFound, forbidden }));
vi.mock("@/lib/permissions/require-auth", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/social/contact-service", () => ({
  ContactService: class {
    request = request;
    accept = accept;
    reject = reject;
    cancel = cancel;
    remove = remove;
  },
}));

const ME = { id: "11111111-1111-4111-8111-111111111111", email: "a@b.c", nick: "Uno", roleGlobal: "user" as const };
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

// notFound() and forbidden() end by throwing a Next signal; these errors stand for them
class NotFoundSignal extends Error {}
class ForbiddenSignal extends Error {}
class RedirectSignal extends Error {}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireAuth).mockResolvedValue(ME);
  request.mockResolvedValue(undefined);
  accept.mockResolvedValue(undefined);
  reject.mockResolvedValue(undefined);
  cancel.mockResolvedValue(undefined);
  remove.mockResolvedValue(undefined);
  notFound.mockImplementation(() => {
    throw new NotFoundSignal();
  });
  forbidden.mockImplementation(() => {
    throw new ForbiddenSignal();
  });
});

describe("requestContactAction", () => {
  it("asks for the Contact as the session's user and refreshes /contacts", async () => {
    const result = await requestContactAction({ targetId: OTHER_ID });

    expect(result).toEqual({ success: true });
    expect(request).toHaveBeenCalledWith(ME.id, OTHER_ID);
    expect(revalidatePath).toHaveBeenCalledWith("/contacts");
  });

  it("without a session, requireAuth redirects and nothing is asked", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RedirectSignal());

    await expect(requestContactAction({ targetId: OTHER_ID })).rejects.toBeInstanceOf(RedirectSignal);
    expect(request).not.toHaveBeenCalled();
  });

  it("an id that is not a uuid is a 404, like a user you cannot see", async () => {
    await expect(requestContactAction({ targetId: "not-an-id" })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(request).not.toHaveBeenCalled();
  });

  it("ContactForbiddenError becomes forbidden() (403)", async () => {
    request.mockRejectedValue(new ContactForbiddenError());

    await expect(requestContactAction({ targetId: OTHER_ID })).rejects.toBeInstanceOf(ForbiddenSignal);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("ContactNotFoundError becomes notFound() (404)", async () => {
    request.mockRejectedValue(new ContactNotFoundError());

    await expect(requestContactAction({ targetId: OTHER_ID })).rejects.toBeInstanceOf(NotFoundSignal);
  });

  it("ContactAlreadyExistsError (409) comes back as a message for the button", async () => {
    request.mockRejectedValue(new ContactAlreadyExistsError());

    const result = await requestContactAction({ targetId: OTHER_ID });

    expect(result).toEqual({ success: false, error: new ContactAlreadyExistsError().message });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("an unexpected error is not hidden", async () => {
    request.mockRejectedValue(new Error("database down"));

    await expect(requestContactAction({ targetId: OTHER_ID })).rejects.toThrow("database down");
  });
});

// The four actions on another user share the same door: one table, the same tests
describe.each([
  { name: "acceptContactAction", action: acceptContactAction, method: accept, gone: "La solicitud ya no existe" },
  { name: "rejectContactAction", action: rejectContactAction, method: reject, gone: "La solicitud ya no existe" },
  { name: "cancelContactAction", action: cancelContactAction, method: cancel, gone: "La solicitud ya no existe" },
  { name: "deleteContactAction", action: deleteContactAction, method: remove, gone: "Ya no sois Contacts" },
])("$name", ({ action, method, gone }) => {
  it("acts as the session's user on the other user's request and refreshes /contacts", async () => {
    const result = await action({ userId: OTHER_ID });

    expect(result).toEqual({ success: true });
    expect(method).toHaveBeenCalledWith(ME.id, OTHER_ID);
    expect(revalidatePath).toHaveBeenCalledWith("/contacts");
  });

  it("without a session, requireAuth redirects and nothing changes", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new RedirectSignal());

    await expect(action({ userId: OTHER_ID })).rejects.toBeInstanceOf(RedirectSignal);
    expect(method).not.toHaveBeenCalled();
  });

  it("an id that is not a uuid is a 404", async () => {
    await expect(action({ userId: "not-an-id" })).rejects.toBeInstanceOf(NotFoundSignal);
    expect(method).not.toHaveBeenCalled();
  });

  it("nothing left to change comes back as a message for the button", async () => {
    method.mockRejectedValue(new ContactNotFoundError());

    const result = await action({ userId: OTHER_ID });

    expect(result).toEqual({ success: false, error: gone });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("an unexpected error is not hidden", async () => {
    method.mockRejectedValue(new Error("database down"));

    await expect(action({ userId: OTHER_ID })).rejects.toThrow("database down");
  });
});
