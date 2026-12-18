// The History page and the event file (P1 single-event disclosure, D-65): the check an auditor runs on a downloaded file,
// the page drawn from a loaded list, the verdict, and the Inspector line for a shown event. The files come from real
// sites (real Poseidon and Ed25519). Drawn as a first paint is: effects do not run, so data is handed in through a stub
// of the polling hook.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { appendToLog, digestOf } from '../../src/resolvers/log';
import { checkDisclosureText, disclosureFileText } from '../../static/shared/disclosure-file';
import { COST_DISCLOSURE_BITS } from '@veil/core';
import { CheckFile, HistoryTab, SendEvent } from '../../static/veil/HistoryTab';
import { DisclosedEventNote } from '../../static/veil/InspectorDrawer';
import { call, makeSite, type Site } from '../backend/harness';

const polled = vi.hoisted(() => ({ data: undefined as unknown, error: undefined as string | undefined }));

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('../../static/shared/hooks', () => ({
  usePoll: () => ({ data: polled.data, error: polled.error, reload: () => undefined }),
  useChangeCount: () => 0,
}));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode; 'aria-label'?: string }) => h('button', { 'aria-label': p['aria-label'] }, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

async function log(s: Site, subject: string): Promise<void> {
  await appendToLog(s.deps, {
    type: 'issue.transitioned',
    subject,
    actorHash: digestOf(`actor:${subject}`),
    sourceAt: s.clock.now,
    sourceId: `chg-${subject}`,
    digest: digestOf(`fields:${subject}`),
  });
}

/** A file as the History page makes it: `log.export` of one event, then the text the download holds. */
async function fileOf(s: Site, seq: number): Promise<string> {
  const out = await call(s, 'log.export', { seq });
  return disclosureFileText(out.disclosure, out.signKey);
}

async function twoLogs() {
  const sup = makeSite('sup');
  const other = makeSite('other');
  for (const subject of ['AUD-1', 'AUD-2', 'AUD-3', 'AUD-4', 'AUD-5']) await log(sup, subject);
  await log(other, 'OTH-1');
  return { sup, other };
}

describe('checkDisclosureText (an auditor with only the file)', () => {
  it('accepts a file from the History page, and names the site id the key hashes to', async () => {
    const { sup } = await twoLogs();
    const v = checkDisclosureText(await fileOf(sup, 3));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.file.leaf.subject).toBe('AUD-4');
    expect(v.org).toBe(v.file.head.org);
    expect(v.org).toMatch(/^[0-9a-f]{32}$/);
  });

  it('refuses a changed event, a changed position, a changed hash and a changed head', async () => {
    const { sup } = await twoLogs();
    type Doc = { leaf: { subject: string; salt: string }; inclusion: { path: string[]; seq: number }; head: { size: number } };
    const doc = JSON.parse(await fileOf(sup, 3)) as Doc;
    const check = (mutate: (d: Doc) => void): ReturnType<typeof checkDisclosureText> => {
      const copy = structuredClone(doc);
      mutate(copy);
      return checkDisclosureText(JSON.stringify(copy));
    };
    expect(check((d) => { d.leaf.subject = 'AUD-9'; })).toEqual({ ok: false, reason: 'leaf-not-in-log' });
    expect(check((d) => { d.leaf.salt = '00'.repeat(16); })).toEqual({ ok: false, reason: 'leaf-not-in-log' });
    expect(check((d) => { d.inclusion.path[0] = '5'; })).toEqual({ ok: false, reason: 'leaf-not-in-log' });
    expect(check((d) => { d.inclusion.seq = 2; })).toEqual({ ok: false, reason: 'inclusion-mismatch' });
    expect(check((d) => { d.head.size = 99; })).toEqual({ ok: false, reason: 'untrusted-head' }); // the signature covers the size
  });

  it('refuses a key that is not the key of the site id on the head, and anything that is not an event file', async () => {
    const { sup, other } = await twoLogs();
    const doc = JSON.parse(await fileOf(sup, 1)) as Record<string, unknown>;
    const otherKey = (await call(other, 'log.export', { seq: 0 })).signKey;
    expect(checkDisclosureText(JSON.stringify({ ...doc, signKey: otherKey }))).toEqual({ ok: false, reason: 'wrong-key' });
    for (const text of ['', '{', 'null', '[]', JSON.stringify({ ...doc, v: 2 }), JSON.stringify({ ...doc, signKey: 'zz' })]) {
      expect(checkDisclosureText(text), text).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('cannot tell whose history it is: a file made with anyone\'s own key checks out, under that key\'s own site id', async () => {
    // The limit the page states: the check shows the event is in the history that SOME site signed. Which site is for the
    // reader to compare, by the id shown, with one the company gave them.
    const { sup, other } = await twoLogs();
    const a = checkDisclosureText(await fileOf(sup, 0));
    const b = checkDisclosureText(await fileOf(other, 0));
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.org).not.toBe(b.org);
  });
});

describe('HistoryTab', () => {
  it('first paint, nothing loaded: the page says what it is and that no event is recorded yet', () => {
    polled.data = undefined;
    const html = renderToStaticMarkup(createElement(HistoryTab));
    expect(html).toContain('Show one event from your history');
    expect(html).toContain('The other events stay hidden');
    expect(html).toContain('No events recorded yet.');
    expect(html).toContain('Check an event file');
  });

  it('draws the loaded list newest first, each event as text, with a choose button that names its event', () => {
    polled.data = {
      size: 2,
      next: null,
      items: [
        { seq: 1, type: 'issue.created', subject: '<img src=x onerror=alert(1)>', sourceAt: 1_765_000_000_000, sourceId: 'chg-2' },
        { seq: 0, type: 'approval.added', subject: 'AUD-1', sourceAt: 1_764_000_000_000, sourceId: 'chg-1' },
      ],
    };
    const html = renderToStaticMarkup(createElement(HistoryTab));
    expect(html).toContain('2 events recorded.');
    expect(html.indexOf('Issue created')).toBeLessThan(html.indexOf('Approval added'));
    expect(html).toContain('aria-label="Choose event 1"');
    expect(html).not.toContain('<img'); // escaped, never markup
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('Show older events'); // `next` is null
    polled.data = undefined;
  });

  it('offers older events when the first page has a next', () => {
    polled.data = { size: 80, next: 30, items: [{ seq: 79, type: 'issue.link', subject: 'X-1', sourceAt: 1, sourceId: 's' }] };
    expect(renderToStaticMarkup(createElement(HistoryTab))).toContain('Show older events');
    polled.data = undefined;
  });
});

describe('SendEvent (show the chosen event to a partner)', () => {
  it('says what it costs and what the partner sees before the click, and asks for a partner and a ticket first', () => {
    const html = renderToStaticMarkup(createElement(SendEvent, { seq: 4 }));
    expect(html).toContain('Show it to a partner');
    expect(html).toContain('It sees no other event.');
    expect(html).toContain(`costs ${COST_DISCLOSURE_BITS} bits`);
    expect(html).toContain('The cost is the same for every event.');
    expect(html).toContain('Show this event to the partner');
    expect(html).toContain('Choose a partner and enter the ticket key first.'); // nothing is entered yet
  });

  it('is part of the page once an event is chosen, and not before', () => {
    polled.data = undefined;
    expect(renderToStaticMarkup(createElement(HistoryTab))).not.toContain('Show it to a partner');
  });
});

describe('CheckFile verdicts', () => {
  const noop = (): void => undefined;

  it('a good file: the site id, every field of the event, and what the check does not show', async () => {
    const { sup } = await twoLogs();
    const v = checkDisclosureText(await fileOf(sup, 2));
    const html = renderToStaticMarkup(createElement(CheckFile, { verdict: v, onVerdict: noop }));
    expect(html).toContain('This event is in the history that site');
    expect(html).toContain(v.ok ? v.org : 'x');
    for (const label of ['Position', 'What happened', 'Subject', 'Who did it (a hash, not the account id)', 'Time the source gave', 'Source id', 'Hash of the changed fields', 'Random salt']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('AUD-3');
    expect(html).toContain('does not show that the event is true in Jira');
    expect(html).not.toContain('AUD-4'); // the page holds the one event the file holds
  });

  it('a bad file says why, in words, and shows no fields', () => {
    for (const [reason, words] of [
      ['invalid', 'This is not an event file.'],
      ['wrong-key', 'does not belong to the site id'],
      ['untrusted-head', 'signature on the history fingerprint does not match'],
      ['leaf-not-in-log', 'not in the history the file names'],
      ['inclusion-mismatch', 'different event or a different history size'],
    ] as const) {
      const html = renderToStaticMarkup(createElement(CheckFile, { verdict: { ok: false, reason }, onVerdict: noop }));
      expect(html, reason).toContain(words);
      expect(html, reason).not.toContain('Random salt');
    }
  });
});

describe('the Inspector line for a shown event', () => {
  const event = { seq: 4, type: 'issue.transitioned', subject: 'AUD-5', sourceAt: 1_765_000_000_000, sourceId: 'chg-5' } as const;
  const note = (e: Parameters<typeof DisclosedEventNote>[0]['event']): string => renderToStaticMarkup(createElement(DisclosedEventNote, { event: e }));

  it('on the sending side says what else the partner holds, and that it holds no other event', () => {
    const html = note(event);
    expect(html).toContain('Event 4: Issue moved to another status. Subject AUD-5.');
    expect(html).toContain('random salt');
    expect(html).toContain('holds no other event');
  });

  it('on the receiving side says whether it matched the fingerprint held for that partner', () => {
    expect(note({ ...event, verified: true })).toContain('in the history fingerprint you hold for this partner');
    expect(note({ ...event, verified: false, reason: 'leaf-not-in-log' })).toContain('It is not in the history fingerprint you hold');
    expect(note({ ...event, verified: false, reason: 'inclusion-mismatch' })).toContain('different version of their history');
    expect(note({ ...event, verified: false, reason: 'flagged' })).toContain('paused');
    expect(note({ ...event, verified: false, reason: 'no-pin' })).toContain('hold no history fingerprint');
    expect(note({ ...event, verified: false, reason: 'something-new' })).toContain('could not be matched'); // an unknown reason still reads whole
  });

  it('draws what a partner sent as text, never as markup', () => {
    const html = note({ ...event, subject: '<script>alert(1)</script>', sourceId: '<b>x</b>', verified: true });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>x');
    expect(html).toContain('&lt;script&gt;');
  });
});
