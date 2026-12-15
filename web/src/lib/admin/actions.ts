"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  blockAccount,
  changeGlobalRole,
  deleteAccount,
  unblockAccount,
  updateAccountNick,
  type AccountActionResult,
  type UpdateNickResult,
} from "@/lib/admin/accounts";
import { decideMessageReports } from "@/lib/admin/message-reports";
import { PrismaMessageReportRepository, type ReportDecision } from "@/lib/social/message-report-repository";
import { requireAdmin } from "@/lib/permissions/require-admin";
import { prisma } from "@/lib/prisma";

// Server Actions of the Admin panel (#102), for forms with useActionState.
// The Admin comes from the session and the database (requireAdmin), never from
// the form. Outside try/catch: requireAdmin redirects or answers 404 by throwing (#199)

// The list and the account page are drawn again with the database's data after an
// action that went through, also with changed: false (another Admin got there first,
// so what the page shows is old), after a refusal for being the last unblocked Admin
// (another Admin was blocked after the page was drawn) and after one for being a Manager
// of a club (named after the page, which lists the clubs, was drawn). Not after the others:
// nothing changed, and for not-found the account page would turn into a 404 and lose
// its message
function redrawPanelIfStale<T extends AccountActionResult | UpdateNickResult>(result: T): T {
  if (result.ok || result.reason === "last-admin" || result.reason === "club-manager") {
    revalidatePath("/admin/accounts", "layout");
  }
  return result;
}

// A field that is missing or not text becomes "", which the service rejects
function textField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function blockAccountAction(_prevState: unknown, formData: FormData): Promise<AccountActionResult> {
  const admin = await requireAdmin();
  return redrawPanelIfStale(
    await blockAccount(prisma, { adminId: admin.id, accountId: textField(formData, "accountId") }),
  );
}

export async function unblockAccountAction(_prevState: unknown, formData: FormData): Promise<AccountActionResult> {
  const admin = await requireAdmin();
  return redrawPanelIfStale(
    await unblockAccount(prisma, { adminId: admin.id, accountId: textField(formData, "accountId") }),
  );
}

export async function updateAccountNickAction(_prevState: unknown, formData: FormData): Promise<UpdateNickResult> {
  const admin = await requireAdmin();
  return redrawPanelIfStale(
    await updateAccountNick(prisma, {
      adminId: admin.id,
      accountId: textField(formData, "accountId"),
      nick: textField(formData, "nick"),
    }),
  );
}

// Two actions, like block and unblock: the form sends only the account, never the role
export async function makeAdminAction(_prevState: unknown, formData: FormData): Promise<AccountActionResult> {
  const admin = await requireAdmin();
  return redrawPanelIfStale(
    await changeGlobalRole(prisma, { adminId: admin.id, accountId: textField(formData, "accountId"), role: "admin" }),
  );
}

export async function removeAdminAction(_prevState: unknown, formData: FormData): Promise<AccountActionResult> {
  const admin = await requireAdmin();
  return redrawPanelIfStale(
    await changeGlobalRole(prisma, { adminId: admin.id, accountId: textField(formData, "accountId"), role: "user" }),
  );
}

// Deleted: its account page no longer exists, so back to the list, which says so
// (?deleted=1). redirect ends by throwing, like requireAdmin: outside try/catch
export async function deleteAccountAction(_prevState: unknown, formData: FormData): Promise<AccountActionResult> {
  const admin = await requireAdmin();
  const result = await deleteAccount(prisma, { adminId: admin.id, accountId: textField(formData, "accountId") });
  if (!result.ok) return redrawPanelIfStale(result);
  revalidatePath("/admin/accounts", "layout");
  redirect("/admin/accounts?deleted=1");
}

// The Admin's decision on a reported message (#105): two actions, like block and unblock, so
// the form never sends the decision. Decided: back to the list, which says so. Not through
// (not-found, or another Admin decided first): the form shows it. Nothing is revalidated then:
// drawing the page again would find no pending report and give a 404 instead of that message
async function decideReport(formData: FormData, decision: ReportDecision) {
  const admin = await requireAdmin();
  const result = await decideMessageReports(new PrismaMessageReportRepository(prisma), {
    adminId: admin.id,
    messageId: textField(formData, "messageId"),
    decision,
  });
  if (!result.ok) return result;
  revalidatePath("/admin/reports", "layout");
  redirect(`/admin/reports?decided=${decision}`);
}

export async function dismissReportAction(_prevState: unknown, formData: FormData) {
  return decideReport(formData, "dismissed");
}

export async function withdrawMessageAction(_prevState: unknown, formData: FormData) {
  return decideReport(formData, "resolved");
}
