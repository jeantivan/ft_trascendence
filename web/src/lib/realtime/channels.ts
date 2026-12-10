// Names of the new realtime channels of each part of the app (ADR 0001); notification and
// resync are older and keep their names where they are. They live here, in the realtime
// layer, so recipients.ts does not depend on each feature.

// Number of approved Spot Requests of an Event (#336): every current member of its club
export const EVENT_ATTENDEES_CHANNEL = "event_attendees_updated";
