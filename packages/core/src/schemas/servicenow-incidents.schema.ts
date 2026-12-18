// Schema data for a ServiceNow incident export (P2 other support desks, 2026-12-18). Pure data. A label default is never
// lowered in place: a change is a new schema id (constraints §1, §4).
// Sources read 2026-12-18: the ServiceNow documentation pages "Exporting data" (CSV, Excel, XML, JSON), "Create an incident"
// (the channel list), "Incident states" and the Table API reference (see servicenow.ts). The internal column names are the
// standard `incident` ones; no ServiceNow page read states them all, so they are marked in servicenow.ts.
// Field names are prefixed `sn_` so they are disjoint from every other `lines` schema (`deriveAuto`). No timestamp field,
// for the reason given in zendesk-tickets.schema.ts.
import type { Schema } from '../types/labels';
import { AGE_DICTIONARY } from './tracker';

export const SERVICENOW_INCIDENTS_SCHEMA: Schema = {
  id: 'servicenow-incidents/1',
  source: 'lines',
  fields: [
    { name: 'sn_state', type: { kind: 'dict', dict: 'states' }, label: 'public' },
    { name: 'sn_priority', type: { kind: 'dict', dict: 'priorities' }, label: 'public' },
    { name: 'sn_impact', type: { kind: 'dict', dict: 'levels' }, label: 'public' },
    { name: 'sn_urgency', type: { kind: 'dict', dict: 'levels' }, label: 'public' },
    { name: 'sn_channel', type: { kind: 'dict', dict: 'channels' }, label: 'public' },
    { name: 'sn_created_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'sn_updated_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    // Presence is Public, the value is not.
    { name: 'sn_has_assignee', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // `category` is a list each instance writes for itself, so no dictionary can name its values: Secret, equality only.
    { name: 'sn_category', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'sn_caller', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'sn_assignee', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'sn_group', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'sn_short_description', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'sn_description', type: { kind: 'opaque' }, label: 'sealed' },
    // Any custom column (`u_` and the name the instance gave it): unknown content fails closed.
    { name: 'sn_custom.*', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    // The incident states of the state model page. VERIFY EXPORT: a customised instance can add or renumber states.
    states: ['other', 'new', 'in_progress', 'on_hold', 'resolved', 'closed', 'canceled'],
    priorities: ['other', 'critical', 'high', 'moderate', 'low', 'planning'],
    levels: ['other', 'high', 'medium', 'low'],
    // The channels the "Create an incident" page lists.
    channels: ['other', 'chat', 'email', 'phone', 'monitoring', 'self_service', 'virtual_agent', 'walk_in'],
    ages: [...AGE_DICTIONARY],
  },
};
