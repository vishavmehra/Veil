// The model route in the screen (P1 item 11): the call the English box makes (`agent.claim`), what each outcome says, the
// button that is offered only after the built-in drafter fails, and the cheaper forms shown after a question went unanswered
// and to the data owner. Run without a screen: the call is a stub and the parts are drawn as static markup.
import { createElement, Suspense } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ResolverRequest, ResolverResponse } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { askModel, modelSaid, offersModel } from '../../static/shared/claim-model';
import type { ModelState } from '../../static/shared/claim-model';
import { COPY, t } from '../../static/shared/copy';
import { LessBox } from '../../static/panel/lazy-parts';
import { CheaperForms } from '../../static/portal/lazy-parts';
import { draftFromEnglish, SCHEMAS } from '@veil/core';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: { children?: ReactNode; isDisabled?: boolean }) => h('button', { disabled: p.isDisabled === true }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const inBoundary = (node: ReactNode): string => renderToStaticMarkup(createElement(Suspense, { fallback: null }, node));
async function afterLoad(node: ReactNode, marker: string): Promise<string> {
  await vi.waitFor(() => { expect(inBoundary(node)).toContain(marker); }, { timeout: 15_000 });
  return inBoundary(node);
}
beforeAll(async () => {
  await Promise.all([import('../../static/panel/ComposeAids'), import('../../static/portal/CheaperForms')]);
}, 90_000);

type ClaimRes = ResolverResponse<'agent.claim'>;
/** A bridge that answers `agent.claim` with `reply` (or rejects) and keeps what it was asked. */
function bridge(reply: ClaimRes | Error): { invoke: Invoke; asked: unknown[] } {
  const asked: unknown[] = [];
  const invoke = ((name: string, request: unknown) => {
    expect(name).toBe('agent.claim');
    asked.push(request);
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  }) as Invoke;
  return { invoke, asked };
}
const DRAFT = 'from requests where status == 401 return exists() as bool';

describe('askModel', () => {
  it('sends the sentence and the schema id and nothing else', async () => {
    const { invoke, asked } = bridge({ draft: DRAFT, provider: 'claude' });
    await askModel(invoke, 'any 401s', 'har/1');
    const request: ResolverRequest<'agent.claim'> = { english: 'any 401s', schemaId: 'har/1' };
    expect(asked).toEqual([request]);
  });

  it('a draft fills the question box, and says which model drafted it', async () => {
    const out = await askModel(bridge({ draft: DRAFT, provider: 'nebius' }).invoke, 'x', 'har/1');
    expect(out).toEqual({ state: { kind: 'drafted', provider: 'nebius' }, draft: DRAFT });
    expect(modelSaid(out.state)).toEqual({ text: t('tx.claim.model.drafted', { provider: 'Nebius' }), error: false });
  });

  it('no model set up says so, and fills nothing', async () => {
    const out = await askModel(bridge({ provider: 'none' }).invoke, 'x', 'har/1');
    expect(out).toEqual({ state: { kind: 'none' } });
    expect(modelSaid(out.state)).toEqual({ text: COPY['tx.claim.model.none'], error: false });
  });

  it('a reply that did not pass is dropped with a plain message that names the model and says nothing was sent', async () => {
    const out = await askModel(bridge({ provider: 'claude' }).invoke, 'x', 'har/1');
    expect(out).toEqual({ state: { kind: 'dropped', provider: 'claude' } });
    const said = modelSaid(out.state);
    expect(said?.text).toBe(t('tx.claim.model.dropped', { provider: 'Claude' }));
    expect(said?.text).toContain('Nothing was sent for you');
  });

  it('a call that fails is an outcome, not a crash, and is shown as an error', async () => {
    const out = await askModel(bridge(new Error('licence-required: agentModel')).invoke, 'x', 'har/1');
    expect(out).toEqual({ state: { kind: 'failed', reason: 'licence-required: agentModel' } });
    expect(modelSaid(out.state)).toEqual({ text: t('tx.claim.model.failed', { reason: 'licence-required: agentModel' }), error: true });
  });

  it('says nothing while idle or waiting', () => {
    const quiet: ModelState[] = [{ kind: 'idle' }, { kind: 'asking' }];
    for (const s of quiet) expect(modelSaid(s)).toBeUndefined();
  });
});

describe('when a model is offered', () => {
  const har = SCHEMAS['har/1'];
  it('not before the built-in drafter has tried, and not when it made a question', () => {
    if (har === undefined) throw new Error('no schema');
    expect(offersModel(undefined)).toBe(false);
    expect(offersModel(draftFromEnglish('is the 401 burst after token refresh?', har))).toBe(false);
  });

  it('when it made none: words it could not place, or words it could not use without guessing', () => {
    if (har === undefined) throw new Error('no schema');
    expect(offersModel(draftFromEnglish('did the checkout flow feel slow for people in Berlin', har))).toBe(true);
    expect(offersModel(draftFromEnglish('401 not after the deploy', har))).toBe(true);
  });
});

describe('the compose box', () => {
  const SECRET_COUNT = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';

  it('a question that went unanswered gets its own note over the cheaper forms, and a free one gets nothing', async () => {
    const note = COPY['tx.less.after.withheld'];
    const html = await afterLoad(createElement(LessBox, { text: SECRET_COUNT, schemaId: 'har/1', note, onUse: () => undefined }), t('tx.less.title'));
    expect(html).toContain(note);
    expect(html).not.toContain(COPY['tx.less.note']);
    expect(html).toContain('exists()');
    expect(inBoundary(createElement(LessBox, { text: 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]', schemaId: 'har/1', note, onUse: () => undefined }))).toBe('');
  });
});

describe('the data owner sees cheaper forms of an incoming question', () => {
  const SECRET_COUNT = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
  const schema = SCHEMAS['har/1'];

  it('lists them with their cost and says that declining does not refund and that nothing is sent', async () => {
    if (schema === undefined) throw new Error('no schema');
    const html = await afterLoad(createElement(CheaperForms, { text: SECRET_COUNT, schema, partner: 'Acme' }), t('tx.portal.less.title'));
    expect(html).toContain('exists()');
    expect(html).toContain(t('tx.portal.less.note', { partner: 'Acme' }));
    expect(html).toContain('does not refund');
    expect(html).not.toMatch(/<button/); // nothing to press: the owner only reads them
  });

  it('shows nothing for a free question or one that cannot be made smaller', async () => {
    if (schema === undefined) throw new Error('no schema');
    const free = createElement(CheaperForms, { text: 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]', schema, partner: 'Acme' });
    const minimal = createElement(CheaperForms, { text: 'from requests where header("cookie") == "abc" return exists() as bool', schema, partner: 'Acme' });
    await vi.waitFor(() => { expect(inBoundary(createElement(CheaperForms, { text: SECRET_COUNT, schema, partner: 'Acme' }))).not.toBe(''); }, { timeout: 15_000 });
    expect(inBoundary(free)).toBe('');
    expect(inBoundary(minimal)).toBe('');
  });
});
