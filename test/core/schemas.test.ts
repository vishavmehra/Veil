import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import {
  CONFLUENCE_PAGES_SCHEMA,
  FRESHDESK_TICKETS_SCHEMA,
  HAR_SCHEMA,
  JIRA_ISSUES_SCHEMA,
  LINES_SCHEMA,
  SCHEMAS,
  SERVICENOW_INCIDENTS_SCHEMA,
  ZENDESK_TICKETS_SCHEMA,
} from '../../packages/core/src/schemas';
import type { Label, Schema } from '../../packages/core/src/types/labels';

const LABELS: Label[] = ['public', 'secret', 'sealed'];
const all: Schema[] = [
  HAR_SCHEMA,
  LINES_SCHEMA,
  JIRA_ISSUES_SCHEMA,
  CONFLUENCE_PAGES_SCHEMA,
  ZENDESK_TICKETS_SCHEMA,
  FRESHDESK_TICKETS_SCHEMA,
  SERVICENOW_INCIDENTS_SCHEMA,
];

describe.each(all)('schema $id', (schema) => {
  it('gives every field a label and a type', () => {
    for (const f of schema.fields) {
      expect(LABELS).toContain(f.label);
      expect(['int', 'ms', 'dict', 'opaque']).toContain(f.type.kind);
    }
  });

  it('has unique field names', () => {
    const names = schema.fields.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('points every dictionary field at a dictionary that exists', () => {
    for (const f of schema.fields) {
      if (f.type.kind === 'dict') expect(Object.keys(schema.dictionaries)).toContain(f.type.dict);
    }
  });

  it('starts every dictionary with its "other" or "none" entry, has no duplicates, and keeps it within the output cap', () => {
    for (const [name, entries] of Object.entries(schema.dictionaries)) {
      expect(['other', 'none'], name).toContain(entries[0]);
      expect(new Set(entries).size, name).toBe(entries.length);
      expect(entries.length, name).toBeLessThanOrEqual(16);
    }
  });

  it('never makes an opaque field Public (a Public field is one the owner would say aloud)', () => {
    for (const f of schema.fields) if (f.type.kind === 'opaque') expect(f.label).not.toBe('public');
  });

  it('declares ranges that make sense', () => {
    for (const f of schema.fields) if (f.type.kind === 'int') expect(f.type.min).toBeLessThanOrEqual(f.type.max);
  });

  it('only wildcards a parent path, one level deep', () => {
    for (const f of schema.fields) if (f.name.includes('*')) expect(f.name).toMatch(/^[a-z_]+\.\*$/);
  });
});

describe('har/1 labels', () => {
  const label = (name: string) => lookupField(HAR_SCHEMA, name)?.label;

  it('has the id the technical document names, and the requests source', () => {
    expect(HAR_SCHEMA.id).toBe('har/1');
    expect(HAR_SCHEMA.source).toBe('requests');
  });

  it('makes structure Public', () => {
    for (const f of ['method', 'status', 'kind', 'endpoint', 'host', 'start_ms', 'duration_ms', 'req_bytes', 'res_bytes', 'error_code']) {
      expect(label(f), f).toBe('public');
    }
  });

  it('makes header presence Public through the has_header wildcard', () => {
    expect(label('has_header.authorization')).toBe('public');
    expect(label('has_header.x-anything')).toBe('public');
    expect(lookupField(HAR_SCHEMA, 'has_header.x')?.type).toEqual({ kind: 'int', min: 0, max: 1 });
  });

  it('makes header values Secret for credentials and Sealed for every other header (content.md §2.1)', () => {
    for (const h of ['authorization', 'cookie', 'set-cookie']) expect(label(`header.${h}`), h).toBe('secret');
    for (const h of ['x-custom-id', 'x-forwarded-for', 'user-agent', 'content-type']) expect(label(`header.${h}`), h).toBe('sealed');
    expect(lookupField(HAR_SCHEMA, 'header.x-custom-id')?.type).toEqual({ kind: 'opaque' });
  });

  it('makes query-string values Sealed and bodies Secret, both opaque', () => {
    expect(label('query.email')).toBe('sealed');
    expect(label('query.anything')).toBe('sealed');
    expect(label('req_body')).toBe('secret');
    expect(label('res_body')).toBe('secret');
    for (const f of ['query.email', 'req_body', 'res_body']) expect(lookupField(HAR_SCHEMA, f)?.type).toEqual({ kind: 'opaque' });
  });

  it('refuses names it does not know (fail closed)', () => {
    expect(lookupField(HAR_SCHEMA, 'password')).toBeUndefined();
    expect(lookupField(HAR_SCHEMA, 'cookie')).toBeUndefined();
    expect(lookupField(HAR_SCHEMA, 'body.x')).toBeUndefined();
  });

  it('lists the dictionaries the pack uses', () => {
    expect(HAR_SCHEMA.dictionaries.kinds).toEqual(['other', 'login', 'logout', 'token_refresh', 'api', 'static']);
    expect(HAR_SCHEMA.dictionaries.methods?.slice(0, 3)).toEqual(['other', 'GET', 'POST']);
    expect(HAR_SCHEMA.dictionaries.error_codes?.[1]).toBe('E_AUTH_EXPIRED');
  });
});

describe('lines/1 labels', () => {
  it('has id lines/1 and the lines source', () => {
    expect(LINES_SCHEMA.id).toBe('lines/1');
    expect(LINES_SCHEMA.source).toBe('lines');
  });

  it('keeps message arguments Sealed and the structure Public', () => {
    expect(lookupField(LINES_SCHEMA, 'message_args')?.label).toBe('sealed');
    for (const f of ['start_ms', 'level', 'component', 'message_template']) expect(lookupField(LINES_SCHEMA, f)?.label, f).toBe('public');
  });
});

describe('SCHEMAS', () => {
  it('is keyed by schema id', () => {
    // P2: the two tracker schemas and the three support-desk schemas were added.
    expect(Object.keys(SCHEMAS).sort()).toEqual([
      'confluence-pages/1',
      'freshdesk-tickets/1',
      'har/1',
      'jira-issues/1',
      'lines/1',
      'servicenow-incidents/1',
      'zendesk-tickets/1',
    ]);
    for (const [id, schema] of Object.entries(SCHEMAS)) expect(schema.id).toBe(id);
  });

  it('has no entry for an unknown id', () => {
    expect(SCHEMAS['har/2']).toBeUndefined();
  });
});
