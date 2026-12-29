// Names of the new realtime channels of each part of the app (ADR 0001); notification and
// resync are older and keep their names where they are. They live here, in the realtime
// layer, so recipients.ts does not depend on each feature.

// Number of approved Spot Requests of an Event (#336): every current member of its club
export const EVENT_ATTENDEES_CHANNEL = "event_attendees_updated";

// A message of an Event's chat was posted or deleted (#337): Managers of the club and
// its admitted Athletes. Only ids: each tab asks for the text, and that read checks access
export const EVENT_MESSAGE_CREATED_CHANNEL = "event_message_created";
export const EVENT_MESSAGE_DELETED_CHANNEL = "event_message_deleted";

// A message of a DM was posted (#155): its two participants while they are Contacts.
// Only ids: each tab asks for the text, and that read checks access again
export const DM_MESSAGE_CREATED_CHANNEL = "dm_message_created";

// A user went online or offline (#370): their accepted Contacts. Payload { userId, online }
export const PRESENCE_CHANNEL = "presence_changed";

// A SessionLog of an Athlete was created, updated, or deleted (#441): only the Athlete
// (if still an active member of the club) and its current Managers. Only ids: clients
// refresh /dashboard via SSR, which checks permissions and health consent.
export const ANALYTICS_UPDATED_CHANNEL = "analytics_updated";

// Health consent changed or health data was purged (#441): only the Athlete and
// current Managers of clubs where they have role "athlete". Only athleteId: never
// says whether consent was given or withdrawn, and never carries metrics.
export const HEALTH_CONSENT_UPDATED_CHANNEL = "health_consent_updated";
