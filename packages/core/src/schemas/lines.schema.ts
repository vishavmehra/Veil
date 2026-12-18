// Schema data for line-oriented application logs. Pure data: decision D-29. Phase P1 (content.md §3.1).
import type { Schema } from '../types/labels';

// DOC-GAP: content.md lists "timestamp, level, component (dict), message-template (dict), message-args (Sealed)" and
// nothing more. Names use underscores because the probe grammar has no hyphen in identifiers. The timestamp is exposed as
// `start_ms` (offset from the first line) so that sequence conditions work the same way as for requests.
// DOC-GAP: components and message_templates are vendor-supplied; the entries below are placeholders for the demo vendor.
// A template is the line text with every variable part replaced by "{}".
export const LINES_SCHEMA: Schema = {
  id: 'lines/1',
  source: 'lines',
  fields: [
    { name: 'start_ms', type: { kind: 'ms' }, label: 'public' },
    { name: 'level', type: { kind: 'dict', dict: 'levels' }, label: 'public' },
    { name: 'component', type: { kind: 'dict', dict: 'components' }, label: 'public' },
    { name: 'message_template', type: { kind: 'dict', dict: 'message_templates' }, label: 'public' },
    { name: 'message_args', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    levels: ['other', 'debug', 'info', 'warn', 'error'],
    components: ['other', 'auth', 'api', 'session', 'db'],
    message_templates: [
      'other',
      'token refresh failed for user {}',
      'session expired for user {}',
      'request {} completed in {} ms',
    ],
  },
};
