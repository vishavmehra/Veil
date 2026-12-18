// Proving worker (technical-doc §5.11, D-43). snarkjs is loaded the way spikes/u02-proof/web/worker.js loaded it:
// the prebuilt browser script, through importScripts, in a classic worker. snarkjs starts its own sub-workers from
// blob: URLs, so the manifest must allow `blob:` (D-42). If that fails here, it retries on one thread.
// The input holds the supplier's own plan, in the supplier's own browser (D-31); it goes nowhere but into the prover.

export interface ProveRequest {
  input: Record<string, string | string[]>;
  wasmUrl: string;
  /** The proving key, split into parts to fit the static host's per-file limit; joined in order here. */
  zkeyPartUrls: readonly string[];
  /** Expected SHA-256 (hex) of the wasm and of the whole joined key, pinned in our own bundle. */
  wasmSha256: string;
  zkeySha256: string;
  snarkjsUrl: string;
  /** Parsed verification key. When present the proof is checked here before it is returned. */
  vkey?: unknown;
}

export type ProveResponse =
  | { ok: true; proof: unknown; publicSignals: string[]; verified: boolean | undefined; ms: number }
  | { ok: false; error: string };

interface Snarkjs {
  groth16: {
    fullProve(
      input: unknown,
      wasm: MemFile,
      zkey: MemFile,
      logger?: unknown,
      wtnsCalcOptions?: unknown,
      proverOptions?: { singleThread?: boolean },
    ): Promise<{ proof: unknown; publicSignals: string[] }>;
    verify(vkey: unknown, publicSignals: string[], proof: unknown): Promise<boolean>;
  };
}

/** snarkjs (through fastfile) accepts an in-memory file in place of a URL. */
interface MemFile {
  type: 'mem';
  data: Uint8Array;
}

const hex = (buf: ArrayBuffer): string => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('a proving file could not be fetched');
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetch every part, join them, and refuse the result unless its SHA-256 is the pinned one. */
async function fetchPinned(urls: readonly string[], sha256: string): Promise<MemFile> {
  const parts = await Promise.all(urls.map(fetchBytes));
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    data.set(p, at);
    at += p.length;
  }
  if (hex(await crypto.subtle.digest('SHA-256', data)) !== sha256) throw new Error('a proving file did not match its pinned hash');
  return { type: 'mem', data };
}

declare function importScripts(...urls: string[]): void;
declare const snarkjs: Snarkjs;

async function prove(request: ProveRequest): Promise<ProveResponse> {
  importScripts(request.snarkjsUrl);
  const started = performance.now();
  const [wasm, zkey] = await Promise.all([
    fetchPinned([request.wasmUrl], request.wasmSha256),
    fetchPinned(request.zkeyPartUrls, request.zkeySha256),
  ]);
  let result: { proof: unknown; publicSignals: string[] };
  try {
    result = await snarkjs.groth16.fullProve(request.input, wasm, zkey);
  } catch {
    result = await snarkjs.groth16.fullProve(request.input, wasm, zkey, undefined, undefined, {
      singleThread: true,
    });
  }
  const verified =
    request.vkey === undefined ? undefined : await snarkjs.groth16.verify(request.vkey, result.publicSignals, result.proof);
  return { ok: true, proof: result.proof, publicSignals: result.publicSignals, verified, ms: performance.now() - started };
}

self.onmessage = (event: MessageEvent<ProveRequest>) => {
  prove(event.data).then(
    (response) => {
      self.postMessage(response);
    },
    (e: unknown) => {
      const response: ProveResponse = { ok: false, error: e instanceof Error ? e.message : 'proving failed' };
      self.postMessage(response);
    },
  );
};
