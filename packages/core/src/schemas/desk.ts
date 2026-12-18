// Shared parts of the support-desk schemas (P2 other support desks). Pure data.

/**
 * Schemas whose records come from a ticket export the data owner drops into the file portal, like a HAR file. They are
 * `lines` records (the probe grammar names no other source besides `requests`, P-1) and their field names are prefixed
 * with the desk (`zd_`, `fd_`, `sn_`), so a probe's field names say which schema it was written for (`deriveAuto`).
 */
export const DESK_SCHEMA_IDS: readonly string[] = ['zendesk-tickets/1', 'freshdesk-tickets/1', 'servicenow-incidents/1'];
