// The production `Deps.verifyGroth16`: snarkjs, in the Forge function. A separate file (not inline in `runtime.ts`) so a
// test can run the real pairing check without building the Forge adapters.
import type { Deps } from '../deps';

// VERIFY IN FORGE (U-15): that the single-thread curve below keeps `schedule.submit` and the inbound proof check inside
// the 25-second limit. Remove this marker when handover.md records a live run.

// Seen live on 2026-12-17 (B-08): with snarkjs's default curve, which starts worker threads, `schedule.submit` ran into
// the 25-second Forge limit. ffjavascript keeps the multi-threaded curve in `globalThis.curve_bn128` and returns it from
// there whenever one is set, so a curve built on one thread and put in that slot is the one `groth16.verify` then uses.
// It is set after `import('snarkjs')` resolves, because loading ffjavascript resets that slot to null.
let singleThreadCurve: Promise<void> | undefined;

/** Resolves false for a proof that does not verify; may reject on input snarkjs cannot read (callers treat that as false). */
export const verifyGroth16Snarkjs: Deps['verifyGroth16'] = async (vkey, publicSignals, proof) => {
  const { groth16, curves } = await import('snarkjs');
  singleThreadCurve ??= curves.getCurveFromName('bn128', { singleThread: true }).then((curve) => {
    (globalThis as { curve_bn128?: unknown }).curve_bn128 = curve;
  });
  await singleThreadCurve;
  return groth16.verify(vkey, publicSignals, proof);
};
