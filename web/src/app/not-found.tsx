import { ErrorNavButton } from "@/components/ErrorNavButton";
import { ErrorPage } from "@/components/ErrorPage";

export default function NotFound() {
  return (
    <ErrorPage
      code="404"
      label="Ruta no encontrada"
      title="Te has salido del track."
      description="La sesión, ruta o enlace al que intentas acceder no existe o ha cambiado de recorrido."
      tone="volt"
    >
      <ErrorNavButton href="/dashboard">
        Volver al Dashboard
      </ErrorNavButton>
      <ErrorNavButton href="/events" variant="ghost">
        Ver próximos Events
      </ErrorNavButton>
    </ErrorPage>
  );
}
