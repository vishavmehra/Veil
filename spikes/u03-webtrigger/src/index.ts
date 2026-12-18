// U-03 / U-05 / U-06 spike. Throwaway. Not production code.
// Two handlers:
//   inbound  web trigger: echoes body hash + size + time. GET <url>/runtime returns a runtime probe (U-06).
//   send     web trigger (used only to invoke the sender on demand): POSTs a small JSON envelope
//            to PARTNER_URL and logs status + round-trip ms. Never logs bodies or the full URL (the URL is a bearer secret).
import { fetch, type WebTriggerContext, type WebTriggerRequest, type WebTriggerResponse } from '@forge/api';
import { createHash, type webcrypto } from 'crypto';

// No DOM lib in this tsconfig: declare the one WebAssembly surface the probe touches.
declare const WebAssembly: { Module: new (bytes: Uint8Array) => unknown };

const json = (statusCode: number, value: unknown): WebTriggerResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(value),
});

// Docs list `userPath` on the request; @forge/api 8.6.1 types do not. Accept either, do not trust the type.
type Req = WebTriggerRequest & { userPath?: string };
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function attempt(fn: () => unknown | Promise<unknown>): Promise<string> {
  try {
    const r = await fn();
    return r === false ? 'false' : 'ok';
  } catch (e) {
    return `error: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
}

// U-06: what does the real Forge runtime expose? Evidence is the JSON this returns.
async function probeRuntime(): Promise<Record<string, unknown>> {
  const c = globalThis.crypto;
  const subtle = c?.subtle;
  const data = new TextEncoder().encode('veil');
  const out: Record<string, unknown> = {
    nodeVersion: process.version,
    v8: process.versions.v8,
    typeofGlobalCrypto: typeof c,
    typeofSubtle: typeof subtle,
    typeofGlobalFetch: typeof globalThis.fetch,
    typeofWebAssembly: typeof WebAssembly,
  };
  if (subtle) {
    out.getRandomValues = await attempt(() => c.getRandomValues(new Uint8Array(8)));
    out.sha256Digest = await attempt(() => subtle.digest('SHA-256', data));
    out.ed25519 = await attempt(async () => {
      const kp = (await subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
      const sig = await subtle.sign('Ed25519', kp.privateKey, data);
      return subtle.verify('Ed25519', kp.publicKey, sig, data);
    });
    out.x25519 = await attempt(async () => {
      const a = (await subtle.generateKey('X25519', true, ['deriveBits'])) as webcrypto.CryptoKeyPair;
      const b = (await subtle.generateKey('X25519', true, ['deriveBits'])) as webcrypto.CryptoKeyPair;
      return subtle.deriveBits({ name: 'X25519', public: b.publicKey }, a.privateKey, 256);
    });
    out.aesGcm = await attempt(async () => {
      const k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      return subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, k, data);
    });
  }
  out.nodeCryptoSha256 = await attempt(() => sha256('veil'));
  // 8-byte empty wasm module: tests whether WebAssembly compile is allowed (snarkjs/circom need it).
  out.wasmCompile = await attempt(() => new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])));
  return out;
}

// `installContext` is an ARI naming the site/product of the installation that ran the function.
// If the sender's value differs from the echo's, the request really crossed installations.
export async function inbound(req: Req, ctx?: WebTriggerContext): Promise<WebTriggerResponse> {
  const tail = req.userPath ?? req.path ?? '';
  const wantsProbe = req.method === 'GET' && (tail.endsWith('/runtime') || req.queryParameters?.probe?.[0] === 'runtime');
  if (wantsProbe) return json(200, await probeRuntime());
  const body = req.body ?? '';
  return json(200, {
    ok: true,
    method: req.method,
    receivedBytes: Buffer.byteLength(body),
    bodySha256: sha256(body),
    receivedAt: new Date().toISOString(),
    installContext: ctx?.installContext,
  });
}

// Invoke with an optional ?bytes=N to pad the envelope (payload size probing).
export async function send(req: Req, ctx?: WebTriggerContext): Promise<WebTriggerResponse> {
  const partner = process.env.PARTNER_URL;
  if (!partner) return json(500, { ok: false, error: 'PARTNER_URL not set (forge variables set + forge deploy)' });
  const pad = Math.min(Math.max(Number(req.queryParameters?.bytes?.[0] ?? 0) || 0, 0), 20_000_000);
  const body = JSON.stringify({ v: 1, kind: 'spike', sentAt: new Date().toISOString(), pad: 'x'.repeat(pad) });
  const t0 = Date.now();
  const result: Record<string, unknown> = { ok: false, sentBytes: Buffer.byteLength(body), senderInstallContext: ctx?.installContext };
  try {
    result.partnerHost = new URL(partner).host;
    const res = await fetch(partner, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    result.status = res.status;
    const text = await res.text();
    result.responseBytes = Buffer.byteLength(text);
    try {
      const echo = JSON.parse(text) as { bodySha256?: string; receivedBytes?: number; installContext?: string };
      result.receiverInstallContext = echo.installContext;
      result.echoedHashMatches = echo.bodySha256 === sha256(body);
      result.echoedBytesMatch = echo.receivedBytes === result.sentBytes;
    } catch {
      result.responseNotJson = true; // egress proxy or platform error page, not our echo
    }
    result.ok = res.ok && result.echoedHashMatches === true;
  } catch (e) {
    result.error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  result.roundTripMs = Date.now() - t0;
  console.log(JSON.stringify({ event: 'send', ...result })); // metadata only, never bodies
  return json(result.ok ? 200 : 502, result);
}
