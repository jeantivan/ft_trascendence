import { ErrorNavButton } from "@/components/ErrorNavButton";
import { ErrorPage } from "@/components/ErrorPage";

export default function Forbidden() {
  return (
    <ErrorPage
      code="403"
      label="Acceso denegado"
      title="No tienes permiso para ver esto."
      description="Tu cuenta no tiene acceso a esta página."
      tone="amber"
    >
      <ErrorNavButton href="/dashboard">
        Volver al Dashboard
      </ErrorNavButton>
    </ErrorPage>
  );
}
