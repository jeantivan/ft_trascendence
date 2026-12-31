import Link from "next/link";
import { formatRunnerNick } from "@/components/club/member-label";
import { DmChat } from "@/components/contacts/DmChat";
import { DmOnlineBadge } from "@/components/contacts/DmOnlineBadge";
import { Avatar } from "@/components/ui/Avatar";
import { getDmPage } from "@/lib/social/queries";

// One DM (#157). getDmPage checks the session and that the reader is one of the two
// participants; anyone else gets a 404. id is the conversation's, not the other user's,
// so the page still opens when the other has deleted their account
export default async function DmPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getDmPage(id);
  const { other } = data;
  const title = other === null ? "Cuenta eliminada" : formatRunnerNick(other.nick);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      {/* The same breadcrumb as an Event's page */}
      <nav aria-label="Ruta de navegación" className="flex flex-wrap items-center gap-2 text-body-sm">
        <Link
          href="/contacts"
          className="rounded text-text-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-volt"
        >
          Contactos
        </Link>
        <span aria-hidden="true" className="text-text-muted">
          /
        </span>
        <span aria-current="page" className="wrap-anywhere font-heading text-session-fartlek">
          {title}
        </span>
      </nav>
      <div className="flex flex-wrap items-center gap-3">
        <Avatar image={other?.image ?? null} alt="" size="md" />
        <h1 className="min-w-0 wrap-anywhere font-heading text-headline-lg-mobile md:text-headline-lg">{title}</h1>
        {other !== null && data.access === "write" && (
          <DmOnlineBadge userId={other.id} onlineIds={data.onlineIds} />
        )}
      </div>
      <DmChat
        conversationId={data.conversationId}
        initialMessages={data.messages}
        initialAccess={data.access}
        viewerId={data.viewerId}
        otherDeleted={other === null}
      />
    </div>
  );
}
