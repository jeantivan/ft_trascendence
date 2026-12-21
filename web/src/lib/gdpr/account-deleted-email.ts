// Confirmation email sent after an account deletion commits (#446).
// Carries no personal data (no email, nick, user id, or OTP code).

import type { MailMessage } from "@/lib/mail/mail-sender";

const SUBJECT = "Tu cuenta de StrideSync ha sido eliminada";

const BODY = [
  "Confirmamos que tu cuenta de StrideSync y tus datos asociados se han borrado de forma permanente.",
  "",
  "Esta acción no se puede deshacer. Los registros técnicos de auditoría y los mensajes conservados sin tu nombre siguen lo indicado en la Política de Privacidad.",
  "",
  "Si alguna vez quieres volver a correr con nosotros, podrás crear una cuenta nueva cuando quieras.",
].join("\n");

export function buildAccountDeletedEmail(): Omit<MailMessage, "to"> {
  return { subject: SUBJECT, text: BODY };
}
