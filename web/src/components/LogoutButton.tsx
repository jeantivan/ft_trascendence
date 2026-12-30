import { Icon } from "@/components/ui/Icon";
import { logoutAction } from "@/lib/auth/actions";

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <button
        type="submit"
        className="flex min-h-11 w-full items-center gap-2.5 rounded px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-overlay hover:text-rpe-max focus-visible:outline-2 focus-visible:outline-volt md:min-h-0"
      >
        <Icon name="logout" size={18} />
        <span>Cerrar sesión</span>
      </button>
    </form>
  );
}
