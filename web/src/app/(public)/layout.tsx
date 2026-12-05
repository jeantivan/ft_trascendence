import { PublicHeader } from "@/components/PublicHeader";
import { LegalLinks } from "@/components/ui/LegalLinks";

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <PublicHeader />
      {children}
      <footer className="flex gap-4 border-t border-border-subtle px-4 py-4 text-sm text-text-secondary md:px-8">
        <LegalLinks />
      </footer>
    </>
  );
}
