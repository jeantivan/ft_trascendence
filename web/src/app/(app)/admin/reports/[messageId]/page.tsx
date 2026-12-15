import { notFound } from "next/navigation";
import { ReportDecisionForm } from "@/components/admin/ReportDecisionForm";
import { ReportedConversationView } from "@/components/admin/ReportedConversationView";
import { Button } from "@/components/ui/Button";
import { getReportedConversationForAdmin } from "@/lib/admin/queries";

// Admin panel (#105): one reported message with its whole conversation. Opening it is
// recorded in audit_log (ADR 0003). 404 for anyone but an Admin (#199), for an unknown or
// malformed id and for a message with no pending report
export default async function AdminReportPage({ params }: { params: Promise<{ messageId: string }> }) {
  const { messageId } = await params;
  const conversation = await getReportedConversationForAdmin(messageId);
  if (!conversation) notFound();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-heading text-3xl font-semibold">Denuncia</h1>
        <Button variant="ghost" href="/admin/reports">
          Volver a denuncias
        </Button>
      </div>
      <ReportedConversationView conversation={conversation} />
      <ReportDecisionForm messageId={conversation.messageId.toString()} />
    </div>
  );
}
