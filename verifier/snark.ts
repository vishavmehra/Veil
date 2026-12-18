// The pairing check on this page: snarkjs's own prebuilt browser script (`snarkjs.min.js`, the file the prover worker
// loads too), used for `groth16.verify` only. Nothing is fetched: the key is part of this page's bundle and the curve
// code is part of snarkjs.min.js.
//
// One thread, as in `src/store/groth16.ts`: the default curve starts worker threads, which need blob: URLs and a policy
// that allows them. A single-thread curve put in `globalThis.curve_bn128` (the slot ffjavascript reads first) is the
// one `groth16.verify` then uses. Checking one proof takes about a second this way.

/** The part of snarkjs's browser global that this page uses. */
export interface Snarkjs {
  groth16: { verify(vkey: unknown, publicSignals: string[], proof: unknown): Promise<boolean> };
  curves: { getCurveFromName(name: string, options?: { singleThread?: boolean }): Promise<unknown> };
}

/** A function that checks a proof against `vkey`. Rejects on input snarkjs cannot read; callers treat that as "does not verify". */
export function groth16Verifier(snarkjs: Snarkjs, vkey: unknown): (publicSignals: string[], proof: unknown) => Promise<boolean> {
  let curve: Promise<void> | undefined;
  return async (publicSignals, proof) => {
    curve ??= snarkjs.curves.getCurveFromName('bn128', { singleThread: true }).then((c) => {
      (globalThis as { curve_bn128?: unknown }).curve_bn128 = c;
    });
    await curve;
    return snarkjs.groth16.verify(vkey, publicSignals, proof);
  };
}
