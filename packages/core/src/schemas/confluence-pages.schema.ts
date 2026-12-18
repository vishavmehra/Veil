// Schema data for a company's own Confluence pages (P2 Agent Gate, docs/plans/p2-agent-gate.md §4.8). Pure data.
// Only the schema and the adapter seam are built: nothing reads Confluence until the owner approves the manifest scope.
// Field names are disjoint from `jira-issues/1` and `lines/1` (see the note there), hence `page_age` and `edit_age`.
import type { Schema } from '../types/labels';
import { AGE_DICTIONARY } from './tracker';

export const CONFLUENCE_PAGES_SCHEMA: Schema = {
  id: 'confluence-pages/1',
  source: 'lines',
  fields: [
    { name: 'content_type', type: { kind: 'dict', dict: 'content_types' }, label: 'public' },
    { name: 'state', type: { kind: 'dict', dict: 'states' }, label: 'public' },
    { name: 'page_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'edit_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'version_count', type: { kind: 'int', min: 0, max: 100_000 }, label: 'public' },
    { name: 'has_parent', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // A space is named by a short key people choose; an author is a person.
    { name: 'space', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'author', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'title', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'body', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'page_labels', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    content_types: ['other', 'page', 'blogpost'],
    states: ['other', 'current', 'draft', 'archived'],
    ages: [...AGE_DICTIONARY],
  },
};
