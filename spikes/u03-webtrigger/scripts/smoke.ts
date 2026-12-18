// Offline smoke test: runs the handlers on LOCAL Node (not the Forge runtime). Run: node scripts/smoke.ts
// Proves handler logic and probe code have no local errors; says nothing about Forge's runtime (that is the point of the spike).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inbound } from '../src/index.ts';

const body = JSON.stringify({ v: 1, hello: 'world' });
const echo = JSON.parse(
  (await inbound({ method: 'POST', body, path: '/x', headers: {}, queryParameters: {} }, { installContext: 'ari:cloud:jira::site/test' })).body ?? '',
);
assert.equal(echo.receivedBytes, Buffer.byteLength(body));
assert.equal(echo.bodySha256, createHash('sha256').update(body).digest('hex'));
assert.equal(echo.installContext, 'ari:cloud:jira::site/test');

const probe = JSON.parse(
  (await inbound({ method: 'GET', body: '', path: '/x', headers: {}, queryParameters: { probe: ['runtime'] } })).body ?? '',
);
for (const k of ['ed25519', 'x25519', 'aesGcm', 'sha256Digest', 'wasmCompile']) assert.equal(probe[k], 'ok', `${k}: ${probe[k]}`);
console.log('smoke ok; local node', probe.nodeVersion);
