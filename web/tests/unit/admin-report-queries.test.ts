import { beforeEach, describe, expect, it, vi } from "vitest";
import { listMessageReports, openReportedConversation } from "@/lib/admin/message-reports";
import { getPendingReportsForAdmin, getReportedConversationForAdmin } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/permissions/require-admin";

vi.mock("@/lib/permissions/require-admin", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/admin/message-reports", () => ({ listMessageReports: vi.fn(), openReportedConversation: vi.fn() }));
vi.mock("@/lib/admin/accounts", () => ({ listAccounts: vi.fn(), getAccount: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

// requireAdmin ends by throwing (redirect or forbidden) when it does not let you in
class ForbiddenSignal extends Error {}

const SESSION_ADMIN = { id: "admin-from-session", email: "a@b.c", nick: "Admin", roleGlobal: "admin" as const };

describe("Admin reads of reported messages (#105)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAdmin).mockResolvedValue(SESSION_ADMIN);
  });

  it("someone who is not an Admin stops at requireAdmin: the list is not read", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenSignal());

    await expect(getPendingReportsForAdmin()).rejects.toBeInstanceOf(ForbiddenSignal);

    expect(listMessageReports).not.toHaveBeenCalled();
  });

  it("someone who is not an Admin stops at requireAdmin: the conversation is not opened, so nothing is audited", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenSignal());

    await expect(getReportedConversationForAdmin("7")).rejects.toBeInstanceOf(ForbiddenSignal);

    expect(openReportedConversation).not.toHaveBeenCalled();
  });

  it("the list is what the service returns", async () => {
    vi.mocked(listMessageReports).mockResolvedValue([]);

    expect(await getPendingReportsForAdmin()).toEqual([]);
    expect(listMessageReports).toHaveBeenCalledTimes(1);
  });

  it("the conversation is opened with the Admin of the session and the id as text, never from the caller", async () => {
    vi.mocked(openReportedConversation).mockResolvedValue(null);

    const result = await getReportedConversationForAdmin("42");

    expect(result).toBeNull();
    expect(openReportedConversation).toHaveBeenCalledWith(expect.anything(), {
      adminId: "admin-from-session",
      messageId: "42",
    });
  });
});
