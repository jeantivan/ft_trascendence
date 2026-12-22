import { ContactsTabs } from "@/components/contacts/ContactsTabs";
import { getContactsPage } from "@/lib/social/queries";

export default async function ContactosPage() {
  // The lists are always the session's user's: getContactsPage takes no id
  const data = await getContactsPage();
  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-heading text-3xl font-semibold">Contactos</h1>
      <ContactsTabs {...data} />
    </div>
  );
}
