// Minimal MCP client for Veil's Forge MCP server: DCR + PKCE OAuth, then JSON-RPC over streamable HTTP.
// No dependencies. Writes auth-url.txt, waits for the browser callback, then transcript.json (no tokens).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = 'cbd58da0-36f7-4464-80e6-728b8b903873';
const RESOURCE = `https://mcp.atlassian.com/forge/${APP}`;
const OUT = path.dirname(fileURLToPath(import.meta.url)); // a URL's pathname keeps %20 for the space in this repo's path
const PORT = 33418;
const REDIRECT = `http://localhost:${PORT}/callback`;
const CALLS = JSON.parse(fs.readFileSync(path.join(OUT, 'calls.json'), 'utf8'));
const transcript = [];
const log = (entry) => { transcript.push({ at: new Date().toISOString(), ...entry }); fs.writeFileSync(path.join(OUT, 'transcript.json'), JSON.stringify(transcript, null, 2)); };

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const prm = await (await fetch(`https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/${APP}`)).json();
const asBase = prm.authorization_servers[0];
const SCOPE = process.env.MCP_SCOPE === 'ALL' ? prm.scopes_supported.join(' ') : (process.env.MCP_SCOPE ?? '');
const asMeta = await (await fetch(`${asBase}/.well-known/oauth-authorization-server`)).json();

const reg = await fetch(asMeta.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ client_name: 'Veil MCP check (local)', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
});
const client = await reg.json();
log({ step: 'dcr', status: reg.status, client_id_present: Boolean(client.client_id), error: client.error ?? null, error_description: client.error_description ?? null });
if (!client.client_id) process.exit(1);

const verifier = b64url(crypto.randomBytes(32));
const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
const state = b64url(crypto.randomBytes(16));
const auth = new URL(asMeta.authorization_endpoint);
for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state, resource: RESOURCE, ...(SCOPE ? { scope: SCOPE } : {}) })) auth.searchParams.set(k, v);
fs.writeFileSync(path.join(OUT, 'auth-url.txt'), auth.toString());

const code = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no callback in 10 minutes')), 600_000);
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, REDIRECT);
    if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('Veil MCP check: authorised. You can close this tab.');
    clearTimeout(timer); srv.close();
    if (u.searchParams.get('state') !== state) reject(new Error('state mismatch'));
    else if (u.searchParams.get('error')) reject(new Error(`${u.searchParams.get('error')}: ${u.searchParams.get('error_description')}`));
    else resolve(u.searchParams.get('code'));
  }).listen(PORT, '127.0.0.1');
}).catch((e) => { log({ step: 'callback', error: e.message }); process.exit(1); });

const tok = await fetch(asMeta.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: RESOURCE }),
});
const token = await tok.json();
log({ step: 'token', status: tok.status, token_type: token.token_type ?? null, scope: token.scope ?? null, expires_in: token.expires_in ?? null, error: token.error ?? null, error_description: token.error_description ?? null });
if (!token.access_token) process.exit(1);

let session = null;
let id = 0;
async function rpc(method, params, notify = false) {
  const body = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++id, method, params };
  const headers = { authorization: `Bearer ${token.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' };
  if (session) headers['mcp-session-id'] = session;
  const res = await fetch(RESOURCE, { method: 'POST', headers, body: JSON.stringify(body) });
  session = res.headers.get('mcp-session-id') ?? session;
  const text = await res.text();
  let parsed = null;
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const datas = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
    parsed = datas.map((d) => { try { return JSON.parse(d); } catch { return d; } }).at(-1) ?? null;
  } else if (text) { try { parsed = JSON.parse(text); } catch { parsed = text.slice(0, 2000); } }
  log({ step: 'rpc', method, params, status: res.status, response: parsed });
  return parsed;
}

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'veil-mcp-check', version: '1.0.0' } });
await rpc('notifications/initialized', {}, true);
const list = await rpc('tools/list', {});
const names = (list?.result?.tools ?? []).map((t) => t.name);
// A call with `"until": "answered"` repeats (every `every` s, at most `tries` times) until the question the last send-probe
// sent is answered, or the data owner refused, withheld or let it expire: the customer's browser answers on its own clock.
let sentId = null;
const settled = (r) => {
  const sc = r?.result?.structuredContent;
  return sc?.answers?.some((a) => a.probeId === sentId) || sc?.unanswered?.some((u) => u.probeId === sentId && u.status !== 'sent');
};
for (const call of CALLS) {
  const name = names.find((n) => n.includes(call.match)) ?? call.match;
  for (let i = 0; i < (call.until ? call.tries ?? 30 : 1); i += 1) {
    if (i > 0) await new Promise((r) => setTimeout(r, (call.every ?? 5) * 1000));
    const r = await rpc('tools/call', { name, arguments: call.arguments });
    sentId = r?.result?.structuredContent?.probeId ?? sentId;
    if (!call.until || sentId === null || settled(r)) break;
  }
}
if (token.refresh_token) {
  const rv = await fetch(asMeta.revocation_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: token.refresh_token, token_type_hint: 'refresh_token', client_id: client.client_id }) });
  log({ step: 'revoke-refresh-token', status: rv.status });
}
log({ step: 'done' });
