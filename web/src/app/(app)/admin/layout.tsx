import Link from "next/link";

// The sections of the Admin panel (#102, #105). The sidebar has one link to the panel; this
// is how the Admin moves between its sections. Not the protection: each page checks its own
// access with requireAdmin
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Secciones de administración" className="flex gap-4 text-sm">
        <Link href="/admin/accounts" className="hover:underline">
          Cuentas
        </Link>
        <Link href="/admin/reports" className="hover:underline">
          Denuncias
        </Link>
      </nav>
      {children}
    </div>
  );
}
