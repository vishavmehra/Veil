// Schema data for a Zendesk ticket export (P2 other support desks, 2026-12-18). Pure data. A label default is never
// lowered in place: a change is a new schema id (constraints §1, §4).
// Sources read 2026-12-18: the Ticket object of the Zendesk ticketing API reference, and the Zendesk Support article
// "Exporting ticket, user, or organization data from your account" (JSON/NDJSON, CSV and XML exports; see zendesk.ts).
// Field names are prefixed `zd_` so they are disjoint from every other `lines` schema (`deriveAuto`).
// There is no timestamp field: a Public creation time would let a counterparty read out every ticket's date with free
// count probes. Ages are Public buckets instead (the vocabulary of the tracker schemas).
import type { Schema } from '../types/labels';
import { AGE_DICTIONARY } from './tracker';

export const ZENDESK_TICKETS_SCHEMA: Schema = {
  id: 'zendesk-tickets/1',
  source: 'lines',
  fields: [
    // Structure: what a vendor needs to judge the state of the work.
    { name: 'zd_status', type: { kind: 'dict', dict: 'statuses' }, label: 'public' },
    { name: 'zd_priority', type: { kind: 'dict', dict: 'priorities' }, label: 'public' },
    { name: 'zd_type', type: { kind: 'dict', dict: 'types' }, label: 'public' },
    { name: 'zd_channel', type: { kind: 'dict', dict: 'channels' }, label: 'public' },
    { name: 'zd_created_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'zd_updated_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    // Presence is Public, the value is not (probe-language §2.3).
    { name: 'zd_has_assignee', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // People, teams and organisations: equality and bucketed counts only, and each question is charged.
    { name: 'zd_requester', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'zd_assignee', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'zd_organization', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'zd_group', type: { kind: 'opaque' }, label: 'secret' },
    // Text written by people, often by the customer's own customers: never in an answer.
    { name: 'zd_subject', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'zd_description', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'zd_tags', type: { kind: 'opaque' }, label: 'sealed' },
    // Any custom ticket field, named `field_<id>`: unknown content fails closed.
    { name: 'zd_custom.*', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    // status, priority and type: the values the ticket reference lists. `other` is any value not listed.
    statuses: ['other', 'new', 'open', 'pending', 'hold', 'solved', 'closed'],
    priorities: ['other', 'urgent', 'high', 'normal', 'low'],
    types: ['other', 'problem', 'incident', 'question', 'task'],
    // VERIFY EXPORT: the reference gives only `web` as an example of `via.channel`; the others are the via types its Via
    // object page names (rule, mobile, API, email, chat). A channel not listed here is `other`.
    channels: ['other', 'web', 'mobile', 'rule', 'api', 'email', 'chat'],
    ages: [...AGE_DICTIONARY],
  },
};
