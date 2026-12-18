// Domain-bound identity on the backend (roadmap §2.2 #8): a site signs a file for its own domain (`partner.invite`), and
// the partner's administrator can confirm by domain instead of by comparing fingerprints (`partner.confirm`). Two real
// fake sites; the web server of each domain is the scripted HTTP of the fetching site. The fetch is the adapter
// `platform.fetchIdentityFile`; a site without it (no approved egress) keeps only the fingerprint check.
import { describe, expect, it } from 'vitest';
import { checkIdentityFile, identityFileUrl, type IdentityCrypto } from '@veil/core';
import { orgIdOf, unhex, utf8, verify } from '@veil/crypto';
import { DOMAIN_FILE_MAX_BYTES } from '../../src/state/domain';
import { fingerprintOf, siteIdentity } from '../../src/state/identity';
import { getPartner, putPartner } from '../../src/state/partners';
import { call, connect, makeSite, orgOf, type Site } from './harness';

const DOMAIN = 'acme-supply.com';
const URL_OF = (d = DOMAIN) => `https://${d}/.well-known/veil-identity.json`;

const ops: IdentityCrypto = {
  orgOf: (k) => orgIdOf(unhex(k)),
  fingerprintOf,
  verify: (sig, text, k) => verify(unhex(sig), utf8(text), unhex(k)),
};

/** The web server of `domain`, as `fetcher` sees it: serves `text` at the well-known URL, everything else as before. */
function serve(fetcher: Site, domain: string, reply: { status: number; text: string } | Error): void {
  const before = fetcher.platform.http.responder;
  fetcher.platform.http.responder = (req) => {
    if (req.url !== URL_OF(domain)) return before(req);
    if (reply instanceof Error) throw reply;
    return reply;
  };
}
const ok = (text: string) => ({ status: 200, text });

/** A joined, not yet confirmed pairing: `b` joined `a`'s invitation. Both partners are pending. */
async function joined() {
  const a = makeSite('a');
  const b = makeSite('b');
  connect(a, b);
  const invite = await call(a, 'partner.invite', {});
  await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
  return { a, b, orgA: await orgOf(a), orgB: await orgOf(b) };
}

const fetched = (s: Site) => s.platform.http.sent.filter((r) => r.url.startsWith('https://acme'));

describe('partner.invite with a domain: the file this site publishes', () => {
  it('returns the signed file for the domain, in normal form, that a partner accepts for these keys', async () => {
    const a = makeSite('a');
    const res = await call(a, 'partner.invite', { domain: ' Acme-Supply.COM ' });
    expect(res.identityFile?.url).toBe(identityFileUrl(DOMAIN));
    const me = await siteIdentity(a.deps);
    const check = checkIdentityFile(
      res.identityFile?.text ?? '',
      { domain: DOMAIN, signKey: me.signKeyHex, sealKey: me.sealKeyHex },
      ops,
    );
    expect(check.ok).toBe(true);
    expect(check.ok && check.file.org).toBe(me.org);
    expect(check.ok && check.file.fingerprint).toBe(me.fingerprint);
  });

  it('is deterministic, so republishing it changes nothing', async () => {
    const a = makeSite('a');
    const one = await call(a, 'partner.invite', { domain: DOMAIN });
    const two = await call(a, 'partner.invite', { domain: DOMAIN });
    expect(two.identityFile).toEqual(one.identityFile);
  });

  it('gives no file when no domain was named, and refuses a domain that is not a public host name', async () => {
    const a = makeSite('a');
    expect((await call(a, 'partner.invite', {})).identityFile).toBeUndefined();
    expect((await call(a, 'partner.invite', { domain: '   ' })).identityFile).toBeUndefined();
    for (const bad of ['localhost', 'https://acme-supply.com', 'acme-supply.com:8443', '10.0.0.1', 'acme']) {
      await expect(call(a, 'partner.invite', { domain: bad })).rejects.toThrow(/domain-check:bad-domain/);
    }
  });

  it('a bad domain does not replace an open invitation: the code already handed out still works', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const invite = await call(a, 'partner.invite', {});
    await expect(call(a, 'partner.invite', { domain: 'localhost' })).rejects.toThrow(/domain-check:bad-domain/);
    await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    expect(await getPartner(a.deps, await orgOf(b))).toBeDefined();
  });

  it('is for administrators only, and carries no secret key', async () => {
    const a = makeSite('a');
    a.platform.jira.admin = false;
    await expect(call(a, 'partner.invite', { domain: DOMAIN })).rejects.toThrow(/administrator/);
    a.platform.jira.admin = true;
    const text = JSON.stringify(await call(a, 'partner.invite', { domain: DOMAIN }));
    const secretSeed = await a.deps.secrets.get('keys:sign');
    expect(secretSeed).toBeDefined();
    expect(text).not.toContain(secretSeed as string);
  });
});

describe('partner.confirm with a domain: the check that replaces comparing fingerprints', () => {
  it('confirms when the file on the domain lists the keys the partner holds, and shows the domain in partner.list', async () => {
    const { a, b, orgA } = await joined();
    const file = (await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? '';
    serve(b, DOMAIN, ok(file));
    b.clock.now += 1000;

    const confirmed = await call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN });
    expect(confirmed.state).toBe('active');
    expect((await getPartner(b.deps, orgA))?.state).toBe('active');

    const list = await call(b, 'partner.list', {});
    expect(list.verifiedDomains).toEqual([{ partner: orgA, domain: DOMAIN, checkedAt: new Date(b.clock.now).toISOString() }]);
    expect(list.domainLookup).toBe(true);
  });

  it('asks for one URL, with a plain GET: no body, no headers, nothing about this site', async () => {
    const { a, b, orgA } = await joined();
    serve(b, DOMAIN, ok((await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? ''));
    await call(b, 'partner.confirm', { partner: orgA, domain: 'ACME-supply.com.' });
    const reqs = fetched(b);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ method: 'GET', url: URL_OF(), body: undefined, headers: undefined });
  });

  it('works both ways: the inviting site can check the joining site against its domain too', async () => {
    const { a, b, orgA, orgB } = await joined();
    serve(b, DOMAIN, ok((await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? ''));
    serve(a, 'globex.io', ok((await call(b, 'partner.invite', { domain: 'globex.io' })).identityFile?.text ?? ''));
    expect((await call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).state).toBe('active');
    expect((await call(a, 'partner.confirm', { partner: orgB, domain: 'globex.io' })).state).toBe('active');
    expect((await call(a, 'partner.list', {})).verifiedDomains?.[0]?.domain).toBe('globex.io');
  });

  it('a replaced invitation fails: the domain publishes the real keys, the address led to someone else', async () => {
    const { b, orgA } = await joined();
    const real = makeSite('real');
    serve(b, DOMAIN, ok((await call(real, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? ''));
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(/domain-check:wrong-keys/);
    expect((await getPartner(b.deps, orgA))?.state).toBe('pending');
    expect((await call(b, 'partner.list', {})).verifiedDomains).toBeUndefined();
  });

  it('the fingerprint check still works after a failed domain check', async () => {
    const { b, orgA } = await joined();
    serve(b, DOMAIN, { status: 404, text: 'not found' });
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow();
    expect((await call(b, 'partner.confirm', { partner: orgA })).state).toBe('active');
    expect((await call(b, 'partner.list', {})).verifiedDomains).toBeUndefined();
  });

  it('a failed check changes nothing: the partner stays pending, no head is sent, no record is written', async () => {
    const { a, b, orgA } = await joined();
    serve(b, DOMAIN, ok((await call(a, 'partner.invite', { domain: 'other.org' })).identityFile?.text ?? '')); // about another domain
    const writes = b.store.writes.length;
    const posts = b.platform.http.sent.filter((r) => r.method === 'POST').length;
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(/domain-check:wrong-domain/);
    expect(b.store.keysSince(writes)).toEqual([]);
    expect(b.platform.http.sent.filter((r) => r.method === 'POST')).toHaveLength(posts);
  });

  it.each([
    ['the web server says 404', { status: 404, text: '' }, 'not-found'],
    ['the web server fails', { status: 503, text: 'down' }, 'unreachable'],
    ['the connection fails', new Error('network: unreachable'), 'unreachable'],
    ['the answer is not the file', ok('<html>hello</html>'), 'malformed'],
    ['the answer is far too long', ok('x'.repeat(DOMAIN_FILE_MAX_BYTES + 1)), 'too-large'],
  ] as const)('refuses when %s', async (_name, reply, reason) => {
    const { b, orgA } = await joined();
    serve(b, DOMAIN, reply);
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(
      new RegExp(`domain-check:${reason}`),
    );
    expect((await getPartner(b.deps, orgA))?.state).toBe('pending');
  });

  it('refuses a signature that does not verify (the file was edited after signing)', async () => {
    const { a, b, orgA } = await joined();
    const file = JSON.parse((await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? '') as { sig: string };
    file.sig = `${file.sig.startsWith('0') ? '1' : '0'}${file.sig.slice(1)}`;
    serve(b, DOMAIN, ok(JSON.stringify(file)));
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(/domain-check:bad-signature/);
  });

  it('never fetches anything for a value that is not a public host name (no steering the request elsewhere)', async () => {
    const { b, orgA } = await joined();
    const before = b.platform.http.sent.length;
    for (const bad of ['localhost', '169.254.169.254', 'acme-supply.com/../x', 'https://acme-supply.com', 'user@acme-supply.com', 'a.internal']) {
      await expect(call(b, 'partner.confirm', { partner: orgA, domain: bad })).rejects.toThrow(/domain-check:bad-domain/);
    }
    expect(b.platform.http.sent).toHaveLength(before);
  });

  it('blank domain means no domain check: the old confirm', async () => {
    const { b, orgA } = await joined();
    const before = b.platform.http.sent.length;
    expect((await call(b, 'partner.confirm', { partner: orgA, domain: '  ' })).state).toBe('active');
    expect(b.platform.http.sent.slice(before).filter((r) => r.method === 'GET')).toEqual([]);
  });

  it('a site that cannot look domains up (no approved egress) refuses the request and keeps the fingerprint check', async () => {
    const { b, orgA } = await joined();
    delete (b.platform as { fetchIdentityFile?: unknown }).fetchIdentityFile;
    const before = b.platform.http.sent.length;
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(/domain-check:unavailable/);
    expect(b.platform.http.sent).toHaveLength(before);
    expect((await call(b, 'partner.list', {})).domainLookup).toBeUndefined();
    expect((await call(b, 'partner.confirm', { partner: orgA })).state).toBe('active');
  });

  it('only an administrator can ask for it, and nothing is fetched before that is checked', async () => {
    const { b, orgA } = await joined();
    b.platform.jira.admin = false;
    const before = b.platform.http.sent.length;
    await expect(call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN })).rejects.toThrow(/administrator/);
    expect(b.platform.http.sent).toHaveLength(before);
  });

  it('the shown domain goes away when the partner presents other keys', async () => {
    const { a, b, orgA } = await joined();
    serve(b, DOMAIN, ok((await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? ''));
    await call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN });
    expect((await call(b, 'partner.list', {})).verifiedDomains).toHaveLength(1);
    const p = await getPartner(b.deps, orgA);
    await putPartner(b.deps, { ...(p as NonNullable<typeof p>), sealKey: 'a'.repeat(64) });
    expect((await call(b, 'partner.list', {})).verifiedDomains).toBeUndefined();
  });

  it('logs the outcome as a rule name and a flag, never the domain or a key', async () => {
    const { a, b, orgA } = await joined();
    serve(b, DOMAIN, ok((await call(a, 'partner.invite', { domain: DOMAIN })).identityFile?.text ?? ''));
    await call(b, 'partner.confirm', { partner: orgA, domain: DOMAIN });
    const partner = await getPartner(b.deps, orgA);
    const lines = b.logs.join('\n');
    expect(lines).toContain('pairing.domain_checked');
    expect(lines).not.toContain(DOMAIN);
    expect(lines).not.toContain(partner?.signKey ?? 'missing');
  });
});
