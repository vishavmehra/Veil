// Schema data for a Freshdesk ticket export (P2 other support desks, 2026-12-18). Pure data. A label default is never
// lowered in place: a change is a new schema id (constraints §1, §4).
// Sources read 2026-12-18: the Ticket attributes and the List All Tickets sections of the Freshdesk API v2 reference, and
// the Freshdesk article "How do I export my tickets from Freshdesk?" (CSV or Excel; see freshdesk.ts).
// Field names are prefixed `fd_` so they are disjoint from every other `lines` schema (`deriveAuto`). No timestamp field,
// for the reason given in zendesk-tickets.schema.ts.
import type { Schema } from '../types/labels';
import { AGE_DICTIONARY } from './tracker';

export const FRESHDESK_TICKETS_SCHEMA: Schema = {
  id: 'freshdesk-tickets/1',
  source: 'lines',
  fields: [
    { name: 'fd_status', type: { kind: 'dict', dict: 'statuses' }, label: 'public' },
    { name: 'fd_priority', type: { kind: 'dict', dict: 'priorities' }, label: 'public' },
    { name: 'fd_source', type: { kind: 'dict', dict: 'sources' }, label: 'public' },
    { name: 'fd_created_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'fd_updated_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    // Presence and a flag are Public, the values behind them are not.
    { name: 'fd_has_responder', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    { name: 'fd_escalated', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // `type` is a list each account writes for itself, so no dictionary can name its values: Secret, equality only.
    { name: 'fd_type', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'fd_requester', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'fd_responder', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'fd_company', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'fd_group', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'fd_subject', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'fd_description', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'fd_tags', type: { kind: 'opaque' }, label: 'sealed' },
    // Any custom ticket field, named as the account named it: unknown content fails closed.
    { name: 'fd_custom.*', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    // Status (2 to 5), priority (1 to 4) and source: the codes and names of the API reference. A custom status is `other`.
    statuses: ['other', 'open', 'pending', 'resolved', 'closed'],
    priorities: ['other', 'low', 'medium', 'high', 'urgent'],
    sources: ['other', 'email', 'portal', 'phone', 'chat', 'feedback_widget', 'outbound_email'],
    ages: [...AGE_DICTIONARY],
  },
};
