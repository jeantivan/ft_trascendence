import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { PendingReportRow } from "@/lib/social/message-report-repository";
import { formatDate } from "./format";
import { chatLabel, reasonLabel } from "./report-labels";

// The pending reports of the Admin panel (#105): one row per message. Who reported is not
// here: it shows only when the Admin opens the report
export function ReportsList({ rows }: { rows: PendingReportRow[] }) {
  if (rows.length === 0) {
    return <EmptyState icon="check" title="No hay denuncias pendientes" size="sm" />;
  }
  return (
    <Card className="overflow-x-auto p-0 sm:p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border-subtle text-text-secondary">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Dónde</th>
            <th scope="col" className="px-4 py-3 font-medium">Autor</th>
            <th scope="col" className="px-4 py-3 font-medium">Denuncias</th>
            <th scope="col" className="px-4 py-3 font-medium">Motivo</th>
            <th scope="col" className="px-4 py-3 font-medium">Primera denuncia</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.messageId.toString()} className="border-b border-border-subtle last:border-0">
              <td className="px-4 py-3">
                <Link href={`/admin/reports/${row.messageId}`} className="font-medium hover:underline">
                  {chatLabel(row.chat)}
                </Link>
              </td>
              <td className="px-4 py-3">
                {row.author === null ? (
                  <span className="text-text-secondary">Cuenta borrada</span>
                ) : (
                  <>
                    {row.author.nick ?? <span className="text-text-secondary">Sin nick</span>}
                    <span className="block text-text-secondary">{row.author.email}</span>
                  </>
                )}
              </td>
              <td className="px-4 py-3">{row.reportCount}</td>
              <td className="px-4 py-3">
                <span className="flex flex-wrap gap-1">
                  {row.reasons.map((reason) => (
                    <Badge key={reason} variant="neutral">
                      {reasonLabel(reason)}
                    </Badge>
                  ))}
                </span>
              </td>
              <td className="px-4 py-3 text-text-secondary">{formatDate(row.firstReportedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
