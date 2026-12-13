// Fixed ids of the demo data, so the upserts always find the same rows and
// other seed files (e.g. session-logs.ts) can point to them.
// Only constants here: importing this file never runs the seed.

export const CLUB_ID = "00000000-0000-4000-8000-000000000001";

export const GROUP_BEGINNERS_ID = "00000000-0000-4000-8000-000000000011";
export const GROUP_ADVANCED_ID = "00000000-0000-4000-8000-000000000012";

export const ADMIN_ID = "00000000-0000-4000-8000-000000000021";
export const MANAGER_ID = "00000000-0000-4000-8000-000000000022";
export const ATHLETE_1_ID = "00000000-0000-4000-8000-000000000023";
export const ATHLETE_2_ID = "00000000-0000-4000-8000-000000000024";

// Demo notifications (#326). BigInt: notifications.id is a bigserial
export const NOTIFICATION_1_ID = BigInt(900001);
export const NOTIFICATION_2_ID = BigInt(900002);
export const NOTIFICATION_3_ID = BigInt(900003);

// Demo Events (#347) and their chats: every Event has one, as createEvent makes
// them together. Numbers 51 and 61 on: PR #340 uses 31 to 43
export const EVENT_TRACK_ID = "00000000-0000-4000-8000-000000000051";
export const EVENT_LONG_RUN_ID = "00000000-0000-4000-8000-000000000052";
export const EVENT_HILLS_ID = "00000000-0000-4000-8000-000000000053";
export const EVENT_GROUP_RUN_ID = "00000000-0000-4000-8000-000000000054";
export const EVENT_TRACK_CHAT_ID = "00000000-0000-4000-8000-000000000061";
export const EVENT_LONG_RUN_CHAT_ID = "00000000-0000-4000-8000-000000000062";
export const EVENT_HILLS_CHAT_ID = "00000000-0000-4000-8000-000000000063";
export const EVENT_GROUP_RUN_CHAT_ID = "00000000-0000-4000-8000-000000000064";

// Demo reports on messages (#156): an Event whose chat has reported messages.
// The Event exists only for this demo; the Events part may reuse it
export const REPORTS_EVENT_ID = "00000000-0000-4000-8000-000000000031";
export const REPORTS_CHAT_ID = "00000000-0000-4000-8000-000000000032";
export const REPORT_1_ID = "00000000-0000-4000-8000-000000000041";
export const REPORT_2_ID = "00000000-0000-4000-8000-000000000042";
export const REPORT_3_ID = "00000000-0000-4000-8000-000000000043";
// BigInt: messages.id is a bigserial
export const MESSAGE_1_ID = BigInt(910001);
export const MESSAGE_2_ID = BigInt(910002);
export const MESSAGE_3_ID = BigInt(910003);
export const MESSAGE_4_ID = BigInt(910004);

// Demo Contacts (#154): a third Athlete in Iniciación, so two Athletes share a
// Group (Flow 7 of #238). Next free number after the users (21 to 24)
export const ATHLETE_3_ID = "00000000-0000-4000-8000-000000000025";
