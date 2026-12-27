import { Badge } from "@/components/ui/Badge";

/**
 * Online status of an accepted Contact (#371): only shown in the Contactos list and the DM header.
 * Text, not only a colour. Offline shows nothing (default asked in #371; Jean may prefer a
 * neutral "Desconectado" badge: then it changes here only).
 */
export function OnlineBadge({ online }: { online: boolean }) {
  if (!online) {
    return null;
  }
  return <Badge variant="success">En línea</Badge>;
}
