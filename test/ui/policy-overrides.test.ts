// The policy form's label changes, made honest about what the server holds (B-13). Since SEC-01 `gate.setPolicy` merges
// overrides: a field left out of a save keeps its stored override, and a label below the schema's own is refused outright.
// So "Remove" may only drop a row that was never saved; a saved row is lowered by naming it at a lower label, which is an
// administrator's action. The last block runs the form's payloads through the real resolver.
import { HAR_SCHEMA } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { t } from '../../static/shared/copy';
import {
  belowDefault,
  dropDefaults,
  loweringsOf,
  overrideRows,
  rowAfterButton,
} from '../../static/shared/policy-overrides';
import { call, makeSite, SCOPE } from '../backend/harness';

const S = HAR_SCHEMA;

describe('overrideRows: what each button on a row will really do', () => {
  it('a row that was never saved can be removed: it only exists in the form', () => {
    expect(overrideRows({ 'header.cookie': 'sealed' }, {}, S)).toEqual([
      { field: 'header.cookie', label: 'sealed', action: 'remove' },
    ]);
  });

  it('a saved row can only be reset: the server keeps it until a lower label is saved', () => {
    expect(overrideRows({ 'header.cookie': 'sealed' }, { 'header.cookie': 'sealed' }, S)).toEqual([
      { field: 'header.cookie', label: 'sealed', action: 'reset' },
    ]);
  });

  it('an unsaved edit over a saved row can be undone, back to what is saved', () => {
    expect(overrideRows({ 'header.cookie': 'secret' }, { 'header.cookie': 'sealed' }, S)).toEqual([
      { field: 'header.cookie', label: 'secret', action: 'undo' },
    ]);
  });

  it('draws nothing for a saved row that is already at the schema\'s own label: it is not an override', () => {
    expect(overrideRows({ 'header.cookie': 'secret' }, { 'header.cookie': 'secret' }, S)).toEqual([]);
  });

  it('keeps the order of the form', () => {
    const rows = overrideRows({ req_body: 'sealed', 'header.cookie': 'sealed' }, { req_body: 'sealed' }, S);
    expect(rows.map((r) => [r.field, r.action])).toEqual([['req_body', 'reset'], ['header.cookie', 'remove']]);
  });
});

describe('rowAfterButton: the form after a row\'s button is pressed', () => {
  const saved = { 'header.cookie': 'sealed' } as const;

  it('remove drops a draft row', () => {
    expect(rowAfterButton('remove', { req_body: 'sealed' }, {}, S, 'req_body')).toEqual({});
  });

  it('reset names the saved field at the schema\'s own label: the one lowering the server accepts', () => {
    expect(rowAfterButton('reset', saved, saved, S, 'header.cookie')).toEqual({ 'header.cookie': 'secret' });
    // a wildcard field takes the wildcard's label (header.* is Sealed, so nothing lower is on offer)
    expect(rowAfterButton('reset', { 'header.x-id': 'sealed' }, { 'header.x-id': 'sealed' }, S, 'header.x-id')).toEqual({
      'header.x-id': 'sealed',
    });
  });

  it('undo goes back to what is saved, or drops the row when nothing is', () => {
    expect(rowAfterButton('undo', { 'header.cookie': 'secret' }, saved, S, 'header.cookie')).toEqual(saved);
    expect(rowAfterButton('undo', { req_body: 'sealed' }, {}, S, 'req_body')).toEqual({});
  });

  it('leaves the other rows alone', () => {
    const both = { 'header.cookie': 'sealed', req_body: 'sealed' } as const;
    expect(rowAfterButton('reset', both, both, S, 'req_body')).toEqual({ 'header.cookie': 'sealed', req_body: 'secret' });
  });
});

describe('loweringsOf: what needs the second click', () => {
  it('is a saved label lowered, not a label below the schema default (which cannot be saved at all)', () => {
    expect(loweringsOf({ 'header.cookie': 'secret' }, { 'header.cookie': 'sealed' })).toEqual([
      { field: 'header.cookie', from: 'sealed', to: 'secret' },
    ]);
  });

  it('is empty for a raise, a new row and an unchanged row', () => {
    expect(loweringsOf({ req_body: 'sealed' }, {})).toEqual([]);
    expect(loweringsOf({ req_body: 'sealed' }, { req_body: 'secret' })).toEqual([]);
    expect(loweringsOf({ req_body: 'sealed' }, { req_body: 'sealed' })).toEqual([]);
  });
});

describe('belowDefault: refused before saving, as the server refuses it', () => {
  it('is a label lower than the schema gives the field', () => {
    expect(belowDefault(S, 'header.cookie', 'public')).toBe('secret');
    expect(belowDefault(S, 'req_body', 'public')).toBe('secret');
    expect(belowDefault(S, 'header.x-id', 'secret')).toBe('sealed');
  });

  it('is undefined for the default itself, a raise, and a field the schema does not have', () => {
    expect(belowDefault(S, 'header.cookie', 'secret')).toBeUndefined();
    expect(belowDefault(S, 'status', 'sealed')).toBeUndefined();
    expect(belowDefault(S, 'no_such_field', 'public')).toBeUndefined();
  });
});

describe('dropDefaults: an override at the field\'s own label is not an override', () => {
  it('drops it, keeps a real raise', () => {
    expect(dropDefaults(S, { 'header.cookie': 'secret', req_body: 'sealed', status: 'public' })).toEqual({ req_body: 'sealed' });
  });
});

describe('copy', () => {
  it('has words for the buttons and for the refusal', () => {
    expect(t('tx.set.override.reset')).toBe('Reset to default');
    expect(t('tx.set.override.undo')).toBe('Undo');
    expect(t('tx.set.override.below', { field: 'req_body', label: t('tx.label.secret') })).toBe(
      'req_body is Secret by default. A change can only raise a label.',
    );
  });

  it('no longer says that removing is how a saved change goes', () => {
    expect(t('tx.set.overrides.note')).toContain('reset');
  });
});

// The guard named in B-13: the form's own payloads, run through the real `gate.setPolicy`.
describe('against gate.setPolicy', () => {
  const FIELD = 'header.cookie'; // Secret by default in har/1
  const request = (labelOverrides: Record<string, 'public' | 'secret' | 'sealed'>) => ({
    scope: SCOPE,
    schemaId: 'har/1',
    budgetBits: 8,
    labelOverrides,
  });

  async function withSealed() {
    const site = makeSite('a');
    await call(site, 'gate.setPolicy', request({ [FIELD]: 'sealed' }));
    return site;
  }

  it('a form that merely left a saved row out changes nothing: this is why Remove cannot be offered on it', async () => {
    const site = await withSealed();
    await call(site, 'gate.setPolicy', request({}));
    expect((await call(site, 'gate.getPolicy', { scope: SCOPE })).labelOverrides).toEqual({ [FIELD]: 'sealed' });
  });

  it('reset, then save: an administrator lowers the stored label to the schema default', async () => {
    const site = await withSealed();
    const saved = { [FIELD]: 'sealed' } as const;
    const payload = rowAfterButton('reset', saved, saved, S, FIELD);
    expect(loweringsOf(payload, saved)).toHaveLength(1); // the form asks for the second click
    site.platform.jira.admin = true;
    await expect(call(site, 'gate.setPolicy', request(payload))).resolves.toEqual({ ok: true });
    const stored = (await call(site, 'gate.getPolicy', { scope: SCOPE })).labelOverrides;
    expect(stored).toEqual({ [FIELD]: 'secret' });
    expect(dropDefaults(S, stored)).toEqual({}); // and the form then shows no override
  });

  it('reset, then save: anyone else is refused, and the stored label is unchanged', async () => {
    const site = await withSealed();
    const saved = { [FIELD]: 'sealed' } as const;
    site.platform.jira.admin = false;
    await expect(call(site, 'gate.setPolicy', request(rowAfterButton('reset', saved, saved, S, FIELD)))).rejects.toThrow(
      /administrator/,
    );
    expect((await call(site, 'gate.getPolicy', { scope: SCOPE })).labelOverrides).toEqual({ [FIELD]: 'sealed' });
  });

  it('a label below the default is refused by the server, which is why the form refuses it first', async () => {
    const site = makeSite('a');
    site.platform.jira.admin = true;
    expect(belowDefault(S, FIELD, 'public')).toBe('secret');
    await expect(call(site, 'gate.setPolicy', request({ [FIELD]: 'public' }))).rejects.toThrow(/can only raise/);
  });
});
