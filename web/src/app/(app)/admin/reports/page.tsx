import { ReportsList } from "@/components/admin/ReportsList";
import { Alert } from "@/components/ui/Alert";
import { getPendingReportsForAdmin } from "@/lib/admin/queries";

// Admin panel (#105): the messages with a pending report, oldest first. 404 for anyone but an
// Admin (#199). ?decided=: the report page's action brought the Admin back here
export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ decided?: string | string[] }>;
}) {
  const { decided } = await searchParams;
  const rows = await getPendingReportsForAdmin();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="font-heading text-3xl font-semibold">Denuncias</h1>
      {decided === "resolved" && <Alert variant="success">Mensaje retirado y denunciantes avisados.</Alert>}
      {decided === "dismissed" && <Alert variant="success">Denuncias desestimadas y denunciantes avisados.</Alert>}
      <ReportsList rows={rows} />
    </div>
  );
}
