import { notify } from "@/lib/notifications/notify";

// The repository takes notify() as a parameter so tests can swap it for a fake
export type Notify = typeof notify;

// The types live in the notification catalog (#326); re-exported so importers keep working
export { MEMBERSHIP_ACCEPTED, MEMBERSHIP_INVITATION_CREATED, MEMBERSHIP_REQUEST_CREATED } from "@/lib/notifications/catalog";
