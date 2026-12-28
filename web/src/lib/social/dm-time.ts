// A DM has no club, so its times are in Madrid, as the notifications and the Admin panel.
// A plain module: the server page (queries.ts) and DmChat in the browser use the same value,
// so SSR and live messages show the same hour
export const DM_TIMEZONE = "Europe/Madrid";
