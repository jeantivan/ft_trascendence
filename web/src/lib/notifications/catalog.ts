// Notification types and their texts (#326). The text function gets only the type, never
// the payload, so no text can show RPE, Feedback or a message (I1)

export const CLUB_WITHOUT_MANAGER = "club_without_manager";
export const ORGANIZATION_CREATED = "organization_created";
export const ORGANIZATION_UPDATED = "organization_updated";
export const MANAGER_ASSIGNED = "manager_assigned";
export const CLUB_MANAGER_ADDED = "club_manager_added";
export const MANAGER_REMOVED = "manager_removed";
export const CLUB_MANAGER_REMOVED = "club_manager_removed";
export const ORGANIZATION_DELETION_SCHEDULED = "organization_deletion_scheduled";
export const ORGANIZATION_DELETION_CANCELLED = "organization_deletion_cancelled";
export const MEMBERSHIP_REQUEST_CREATED = "membership_request_created";
export const MEMBERSHIP_INVITATION_CREATED = "membership_invitation_created";
export const MEMBERSHIP_ACCEPTED = "membership_accepted";
export const MEMBERSHIP_REMOVED = "membership_removed";
export const TRAINING_TEMPLATE_CREATED = "training_template_created";
export const TRAINING_TEMPLATE_UPDATED = "training_template_updated";
export const TRAINING_TEMPLATE_DELETED = "training_template_deleted";
export const TRAINING_TEMPLATE_ASSIGNED = "training_template_assigned";
export const TRAINING_SESSION_UPDATED = "training_session_updated";
export const TRAINING_SESSION_DELETED = "training_session_deleted";
export const CUSTOMIZED_SESSION_CREATED = "customized_session_created";
export const CUSTOMIZED_SESSION_UPDATED = "customized_session_updated";
export const CUSTOMIZED_SESSION_DELETED = "customized_session_deleted";
export const SESSION_LOG_CREATED = "session_log_created";
export const SESSION_LOG_UPDATED = "session_log_updated";
export const SESSION_LOG_DELETED = "session_log_deleted";
export const VOLUME_ALERT = "volume_alert";
export const EVENT_SPOT_REQUESTED = "event_spot_requested";
export const EVENT_SPOT_APPROVED = "event_spot_approved";
export const EVENT_SPOT_REJECTED = "event_spot_rejected";
export const EVENT_SPOT_EXPELLED = "event_spot_expelled";
export const EVENT_CANCELLED = "event_cancelled";
export const EVENT_UPDATED = "event_updated";
export const EVENT_DELETED = "event_deleted";
export const FEEDBACK_RECEIVED = "feedback_received";
export const CONTACT_REQUEST_CREATED = "contact_request_created";
export const CONTACT_REQUEST_ACCEPTED = "contact_request_accepted";
// One per DM message (#155); the payload carries only the conversation and message ids
export const DM_MESSAGE_RECEIVED = "dm_message_received";
// A new report on a message (#156): to every Admin, ids only (reportId, messageId)
export const MESSAGE_REPORT_CREATED = "message_report_created";
// The Admin's decision on a reported message (#105): the reporters are told either way,
// the author only when the message is withdrawn
export const MESSAGE_REPORT_DISMISSED = "message_report_dismissed";
export const MESSAGE_REPORT_RESOLVED = "message_report_resolved";
export const MESSAGE_WITHDRAWN = "message_withdrawn";
// Admin actions on an account (#444); block and delete do not notify
export const ACCOUNT_ROLE_CHANGED = "account_role_changed";
export const ACCOUNT_NICK_UPDATED = "account_nick_updated";
export const ACCOUNT_UNBLOCKED = "account_unblocked";
// Events, Groups and Club Resources (#443). A change of members has two audiences, each with its
// own text: GROUP_MEMBER_ goes to the Athlete who joins or leaves, CLUB_GROUP_MEMBER_ to the
// club's other Managers. In CLUB_RESOURCE_, CLUB is part of the name Club Resource
export const EVENT_CREATED = "event_created";
export const GROUP_CREATED = "group_created";
export const GROUP_UPDATED = "group_updated";
export const GROUP_DELETED = "group_deleted";
export const GROUP_MEMBER_ADDED = "group_member_added";
export const GROUP_MEMBER_REMOVED = "group_member_removed";
export const CLUB_GROUP_MEMBER_ADDED = "club_group_member_added";
export const CLUB_GROUP_MEMBER_REMOVED = "club_group_member_removed";
export const CLUB_RESOURCE_CREATED = "club_resource_created";
export const CLUB_RESOURCE_DELETED = "club_resource_deleted";

// Both fields are required: a new type cannot be added without deciding if it is mandatory
type CatalogEntry = {
  text: string;
  // Sent even when the user has notifications disabled: legal notices about the club or the account
  mandatory: boolean;
};

const NOTIFICATION_CATALOG: Record<string, CatalogEntry> = {
  [CLUB_WITHOUT_MANAGER]: { text: "Un club se ha quedado sin Manager", mandatory: true },
  [ORGANIZATION_CREATED]: { text: "Te han nombrado Manager de un nuevo club", mandatory: false },
  [ORGANIZATION_UPDATED]: { text: "Han cambiado los datos de tu club", mandatory: false },
  [MANAGER_ASSIGNED]: { text: "Te han nombrado Manager de un club", mandatory: false },
  [CLUB_MANAGER_ADDED]: { text: "Se ha nombrado un nuevo Manager en tu club", mandatory: false },
  [MANAGER_REMOVED]: { text: "Ya no eres Manager de un club", mandatory: false },
  [CLUB_MANAGER_REMOVED]: { text: "Se ha retirado un Manager de tu club", mandatory: false },
  [ORGANIZATION_DELETION_SCHEDULED]: { text: "Se ha programado el borrado de tu club", mandatory: true },
  [ORGANIZATION_DELETION_CANCELLED]: { text: "Se ha cancelado el borrado de tu club", mandatory: true },
  [MEMBERSHIP_REQUEST_CREATED]: { text: "Alguien ha pedido entrar en tu club", mandatory: false },
  [MEMBERSHIP_INVITATION_CREATED]: { text: "Tienes una invitación a un club", mandatory: false },
  // Goes to the Athlete (request approved) and to the Manager who invited (invitation accepted):
  // short on purpose until a separate PR splits this type in two (#326)
  [MEMBERSHIP_ACCEPTED]: { text: "Solicitud aceptada", mandatory: false },
  [MEMBERSHIP_REMOVED]: { text: "Ya no eres miembro de un club", mandatory: false },
  [TRAINING_TEMPLATE_CREATED]: { text: "Otro Manager ha creado una plantilla", mandatory: false },
  [TRAINING_TEMPLATE_UPDATED]: { text: "Otro Manager ha editado una plantilla", mandatory: false },
  [TRAINING_TEMPLATE_DELETED]: { text: "Otro Manager ha eliminado una plantilla", mandatory: false },
  [TRAINING_TEMPLATE_ASSIGNED]: { text: "Te ha sido asignada una plantilla de entrenamiento", mandatory: false },
  [TRAINING_SESSION_UPDATED]: { text: "Una sesión de tu grupo ha cambiado", mandatory: false },
  [TRAINING_SESSION_DELETED]: { text: "Una sesión de tu grupo ha sido eliminada", mandatory: false },
  [CUSTOMIZED_SESSION_CREATED]: { text: "Tienes una nueva sesión personalizada", mandatory: false },
  [CUSTOMIZED_SESSION_UPDATED]: { text: "Una de tus sesiones personalizadas ha cambiado", mandatory: false },
  [CUSTOMIZED_SESSION_DELETED]: { text: "Se ha eliminado una de tus sesiones personalizadas", mandatory: false },
  [SESSION_LOG_CREATED]: { text: "Se ha registrado una sesión de entrenamiento", mandatory: false },
  [SESSION_LOG_UPDATED]: { text: "Se ha actualizado el registro de una sesión", mandatory: false },
  [SESSION_LOG_DELETED]: { text: "Se ha eliminado el registro de una sesión", mandatory: false },
  [VOLUME_ALERT]: { text: "Alerta de volumen semanal (>10 %)", mandatory: false },
  [EVENT_SPOT_REQUESTED]: { text: "Alguien ha pedido plaza en un Event", mandatory: false },
  [EVENT_SPOT_APPROVED]: { text: "Te han admitido en un Event", mandatory: false },
  [EVENT_SPOT_REJECTED]: { text: "No te han admitido en un Event", mandatory: false },
  [EVENT_SPOT_EXPELLED]: { text: "Ya no tienes plaza en un Event", mandatory: false },
  [EVENT_CANCELLED]: { text: "Se ha cancelado un Event en el que pediste plaza", mandatory: false },
  [EVENT_UPDATED]: { text: "Ha cambiado un Event en el que pediste plaza", mandatory: false },
  [EVENT_DELETED]: { text: "Se ha eliminado un Event en el que pediste plaza", mandatory: false },
  [FEEDBACK_RECEIVED]: { text: "Tienes un nuevo Feedback", mandatory: false },
  [CONTACT_REQUEST_CREATED]: { text: "Tienes una nueva solicitud de contacto", mandatory: false },
  [CONTACT_REQUEST_ACCEPTED]: { text: "Se ha aceptado tu solicitud de contacto", mandatory: false },
  // Never the text of the message: notificationText only sees the type (I1)
  [DM_MESSAGE_RECEIVED]: { text: "Nuevo mensaje", mandatory: false },
  // Mandatory: the Terms (section 8) promise that an Admin reviews every report
  [MESSAGE_REPORT_CREATED]: { text: "Nueva denuncia", mandatory: true },
  [MESSAGE_REPORT_DISMISSED]: { text: "Hemos revisado tu denuncia y no hemos retirado el mensaje", mandatory: false },
  [MESSAGE_REPORT_RESOLVED]: { text: "Hemos revisado tu denuncia y hemos retirado el mensaje", mandatory: false },
  // A legal notice (Terms 7 and 8): the decision, the rule and how to appeal. The text never
  // carries the message, only the type does the work (I1)
  [MESSAGE_WITHDRAWN]: {
    text:
      "Hemos retirado un mensaje tuyo tras una denuncia, por incumplir el apartado 7 de los Términos (Conducta y denuncias). " +
      "Si no estás de acuerdo, escribe a legal@stridesync.fit en un máximo de 72 horas laborables",
    mandatory: true,
  },
  [ACCOUNT_ROLE_CHANGED]: { text: "El administrador ha cambiado el rol de tu cuenta", mandatory: false },
  [ACCOUNT_NICK_UPDATED]: { text: "El administrador ha actualizado tu nick", mandatory: false },
  [ACCOUNT_UNBLOCKED]: { text: "Tu cuenta ha sido desbloqueada", mandatory: false },
  [EVENT_CREATED]: { text: "Hay un nuevo Event en tu club", mandatory: false },
  [GROUP_CREATED]: { text: "Otro Manager ha creado un grupo", mandatory: false },
  [GROUP_UPDATED]: { text: "Otro Manager ha editado un grupo", mandatory: false },
  // Neutral: an Admin can delete a Group too (group.delete)
  [GROUP_DELETED]: { text: "Se ha eliminado un grupo de tu club", mandatory: false },
  [GROUP_MEMBER_ADDED]: { text: "Te han añadido a un grupo", mandatory: false },
  [GROUP_MEMBER_REMOVED]: { text: "Ya no estás en un grupo", mandatory: false },
  [CLUB_GROUP_MEMBER_ADDED]: { text: "Otro Manager ha añadido a un Athlete a un grupo", mandatory: false },
  [CLUB_GROUP_MEMBER_REMOVED]: { text: "Otro Manager ha retirado a un Athlete de un grupo", mandatory: false },
  [CLUB_RESOURCE_CREATED]: { text: "Hay un nuevo recurso en tu club", mandatory: false },
  [CLUB_RESOURCE_DELETED]: { text: "Se ha eliminado un recurso de tu club", mandatory: false },
};

export const MANDATORY_TYPES = Object.keys(NOTIFICATION_CATALOG).filter(
  (type) => NOTIFICATION_CATALOG[type].mandatory,
);

// For a type the catalog does not know yet (I7): neutral, true for read and unread ones
const GENERIC_TEXT = "Aviso de StrideSync";

export function notificationText(type: string): string {
  // hasOwn: a type such as "toString" must not find what every object inherits
  if (Object.hasOwn(NOTIFICATION_CATALOG, type)) {
    return NOTIFICATION_CATALOG[type].text;
  }
  return GENERIC_TEXT;
}
