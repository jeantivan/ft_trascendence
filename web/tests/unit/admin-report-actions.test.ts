import { beforeEach, describe, expect, it, vi } from "vitest";
import { dismissReportAction, withdrawMessageAction } from "@/lib/admin/actions";
import { decideMessageReports } from "@/lib/admin/message-reports";
import { requireAdmin } from "@/lib/permissions/require-admin";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

vi.mock("@/lib/permissions/require-admin", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/admin/message-reports", () => ({ decideMessageReports: vi.fn() }));
vi.mock("@/lib/admin/accounts", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

// requireAdmin and redirect end by throwing
class ForbiddenSignal extends Error {}
class RedirectSignal extends Error {}

const SESSION_ADMIN = { id: "admin-from-session", email: "a@b.c", nick: "Admin", roleGlobal: "admin" as const };

function formWith(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

describe("Admin report actions (#105)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAdmin).mockResolvedValue(SESSION_ADMIN);
    vi.mocked(redirect).mockImplementation(() => {
      throw new RedirectSignal();
    });
  });

  it("someone who is not an Admin stops at requireAdmin: nothing is decided or redrawn", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenSignal());

    await expect(dismissReportAction(null, formWith({ messageId: "7" }))).rejects.toBeInstanceOf(ForbiddenSignal);
    await expect(withdrawMessageAction(null, formWith({ messageId: "7" }))).rejects.toBeInstanceOf(ForbiddenSignal);

    expect(decideMessageReports).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("dismiss: decides dismissed with the session Admin and the message of the form, redraws and goes back to the list", async () => {
    vi.mocked(decideMessageReports).mockResolvedValue({ ok: true, closedCount: 1, reporterIds: [] });

    await expect(dismissReportAction(null, formWith({ messageId: "7" }))).rejects.toBeInstanceOf(RedirectSignal);

    expect(decideMessageReports).toHaveBeenCalledWith(expect.anything(), {
      adminId: "admin-from-session",
      messageId: "7",
      decision: "dismissed",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/reports", "layout");
    expect(redirect).toHaveBeenCalledWith("/admin/reports?decided=dismissed");
  });

  it("withdraw: decides resolved and goes back to the list", async () => {
    vi.mocked(decideMessageReports).mockResolvedValue({ ok: true, closedCount: 2, reporterIds: [] });

    await expect(withdrawMessageAction(null, formWith({ messageId: "7" }))).rejects.toBeInstanceOf(RedirectSignal);

    expect(decideMessageReports).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ decision: "resolved" }));
    expect(redirect).toHaveBeenCalledWith("/admin/reports?decided=resolved");
  });

  it.each([["already-decided"], ["not-found"]] as const)(
    "%s: the page is drawn again, no redirect, and the form gets the result",
    async (reason) => {
      vi.mocked(decideMessageReports).mockResolvedValue({ ok: false, reason });

      const result = await withdrawMessageAction(null, formWith({ messageId: "7" }));

      expect(result).toEqual({ ok: false, reason });
      expect(revalidatePath).toHaveBeenCalledWith("/admin/reports", "layout");
      expect(redirect).not.toHaveBeenCalled();
    },
  );

  it("a missing messageId reaches the service as empty text, which it refuses as not-found", async () => {
    vi.mocked(decideMessageReports).mockResolvedValue({ ok: false, reason: "not-found" });

    await dismissReportAction(null, new FormData());

    expect(decideMessageReports).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ messageId: "" }));
  });
});
