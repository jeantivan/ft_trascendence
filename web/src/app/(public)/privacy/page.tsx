import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Política de Privacidad",
  description: "Qué datos personales guarda StrideSync, para qué los usa y qué derechos tienes sobre ellos.",
};

export default function PrivacyPolicyPage() {
  return <LegalPage file="privacy-policy.md" />;
}
