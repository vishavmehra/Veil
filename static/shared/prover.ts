// Main-thread side of browser proving: fetch the verification key, start the worker, return the proof.
// The `?url` import makes Vite copy the prebuilt snarkjs script next to the bundle and hand back its address, which
// the classic worker then loads with importScripts (as the U-02 spike did). No CDN: the file ships with the bundle.
import { sha256Hex } from '@veil/crypto';
import snarkjsUrl from '../../node_modules/snarkjs/build/snarkjs.min.js?url';
import proverWorkerUrl from './prover.worker.ts?worker&url';
import { PROVER_FILES } from './prover-assets';
import { PROVER_ASSETS } from './prover-config';
import type { ProveRequest, ProveResponse } from './prover.worker';

export interface ProofOutput {
  proof: unknown;
  publicSignals: string[];
  /** SHA-256 of the verification key file, as technical-doc §5.11 defines `circuitId`. */
  circuitId: string;
  /** Result of the check run on this device before sending, if the key could be loaded. */
  verifiedHere: boolean | undefined;
  ms: number;
}

export type ProveFn = (input: ProveRequest['input']) => Promise<ProofOutput>;

const absolute = (url: string): string => new URL(url, document.baseURI).href;

/**
 * Start the worker from a blob: bootstrap. A worker loaded from its own URL takes the content security policy sent with
 * that file, and on the Forge CDN that policy has no 'unsafe-eval', so WebAssembly.compile failed (seen live 2026-12-17,
 * B-08). A blob: worker inherits the frame's policy instead, which the manifest sets and U-01 confirmed allows wasm.
 */
let bootstrapUrl: string | undefined;
function startProverWorker(): Worker {
  // One small blob per page, never revoked: revoking right after `new Worker` can race the worker's own load.
  bootstrapUrl ??= URL.createObjectURL(
    new Blob([`importScripts(${JSON.stringify(absolute(proverWorkerUrl))});`], { type: 'text/javascript' }),
  );
  return new Worker(bootstrapUrl);
}

/** Build the proof in a Web Worker. Throws on any failure; the caller shows one fixed message and sends nothing. */
export const proveInBrowser: ProveFn = async (input) => {
  // P1 item 3: only the staffed circuit takes a task list. A plan committed for one circuit cannot be proved with the other's
  // files; say so plainly instead of letting the witness calculator fail on an unknown input.
  if ('perm' in input !== (PROVER_FILES.circuit === 'staffed')) throw new Error('the staged proving files are not the circuit this plan was committed for');
  const vkeyText = await (await fetch(absolute(PROVER_ASSETS.vkeyUrl))).text();
  const circuitId = sha256Hex(vkeyText);
  if (circuitId !== PROVER_ASSETS.vkeySha256) throw new Error('the verification key did not match its pinned hash');
  const worker = startProverWorker();
  try {
    const response = await new Promise<ProveResponse>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ProveResponse>) => {
        resolve(event.data);
      };
      worker.onerror = () => {
        reject(new Error('the proving worker failed to start'));
      };
      const request: ProveRequest = {
        input,
        wasmUrl: absolute(PROVER_ASSETS.wasmUrl),
        zkeyPartUrls: PROVER_ASSETS.zkeyPartUrls.map(absolute),
        wasmSha256: PROVER_ASSETS.wasmSha256,
        zkeySha256: PROVER_ASSETS.zkeySha256,
        snarkjsUrl: absolute(snarkjsUrl),
        vkey: JSON.parse(vkeyText) as unknown,
      };
      worker.postMessage(request);
    });
    if (!response.ok) throw new Error(response.error);
    return {
      proof: response.proof,
      publicSignals: response.publicSignals,
      circuitId,
      verifiedHere: response.verified,
      ms: response.ms,
    };
  } finally {
    worker.terminate();
  }
};
