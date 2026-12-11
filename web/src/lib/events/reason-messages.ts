// The texts of the reasons an Event action returns (#347, #348). Not in actions.ts: a
// "use server" file may only export async functions, and the Event's page (#350) shows
// the Feedback reasons too

// The reasons that reach the form as a text: the Event and Spot Request ones agreed
// with the team (#347), the Feedback ones in #348, pending-reports in #352. Record
// needs every key: a reason without its text does not compile
export type MessageReason =
  | "starts-in-the-past"
  | "invalid-session"
  | "cancelled"
  | "started"
  | "rejected"
  | "no-request"
  | "status-changed"
  | "no-session"
  | "not-started"
  | "not-approved"
  | "not-member"
  | "no-consent"
  | "duplicate"
  | "pending-reports";

// The three reasons about the Athlete share one text: the Manager does not learn from
// it that the Athlete withdrew their health consent
const CANNOT_RECEIVE_FEEDBACK = "Ya no puedes dar Feedback a este Athlete: recarga la página";

export const REASON_MESSAGES: Record<MessageReason, string> = {
  "starts-in-the-past": "No está permitido introducir horas ni fechas pasadas",
  "invalid-session": "Elige una Template Session de un Group de tu club",
  "cancelled": "Este Event está cancelado",
  "started": "Este Event ya ha empezado",
  "rejected": "Tu solicitud de plaza para este Event fue rechazada",
  "no-request": "Esa solicitud de plaza ya no existe",
  "status-changed": "Otra persona ha cambiado esta solicitud: recarga la página",
  "no-session": "Solo los Events que vienen de una Training Template admiten Feedback",
  "not-started": "Podrás dar Feedback cuando empiece este Event",
  "not-approved": CANNOT_RECEIVE_FEEDBACK,
  "not-member": CANNOT_RECEIVE_FEEDBACK,
  "no-consent": CANNOT_RECEIVE_FEEDBACK,
  // The 409 of #238: the unique index stopped a second Feedback from this Manager
  "duplicate": "Ya has dado Feedback a este Athlete en este Event: recarga la página",
  // The Event cannot be deleted while its chat has a pending report (#352)
  "pending-reports":
    "Este Event tiene denuncias pendientes: no se puede borrar hasta que el Admin las revise",
};
