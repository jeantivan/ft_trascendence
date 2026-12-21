import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Términos de Servicio",
  description: "Las condiciones para usar StrideSync: tu cuenta, tus contenidos y las normas de uso.",
};

export default function TermsofServicePage() {
  return <LegalPage file="terms-of-service.md" />;
}
