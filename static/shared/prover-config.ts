// Where the browser fetches the proving files from (D-43, D-46). They ship inside the app's own `veil` resource, so
// the address is relative to the page and the app has no external client egress at all.
//
// The files are public (a circuit program and its proving and verification keys; never data). About 70 MB in total,
// under the 100 MB per-resource limit in Forge's resource-limits page (checked 2026-12-17). `scripts/stage-prover-assets.mjs`
// stages them into static/veil/public/prover/ and pins their SHA-256 in `prover-assets.ts`; the worker checks them.
// VERIFY IN FORGE (U-15): `forge deploy` accepts the bundle and the frame serves the files at this relative path.
import { PROVER_FILES } from './prover-assets';

export const PROVER_BASE_URL = './prover';

export const PROVER_ASSETS = {
  wasmUrl: `${PROVER_BASE_URL}/schedule.wasm`,
  zkeyUrl: `${PROVER_BASE_URL}/schedule.zkey.0`,
  zkeyPartUrls: Array.from({ length: PROVER_FILES.zkeyParts }, (_, i) => `${PROVER_BASE_URL}/schedule.zkey.${i}`),
  vkeyUrl: `${PROVER_BASE_URL}/schedule.vkey.json`,
  wasmSha256: PROVER_FILES.wasmSha256,
  zkeySha256: PROVER_FILES.zkeySha256,
  /** SHA-256 of vkey.json = the circuit id (technical-doc §5.11); the backend pins the same value. */
  vkeySha256: PROVER_FILES.vkeySha256,
} as const;
