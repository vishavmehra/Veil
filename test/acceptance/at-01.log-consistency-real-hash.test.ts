// AT-01 on the backend's own log, scaled to fit `npm run check`: the real Poseidon hash costs about 1.5 ms per node, so
// the full run (1,000 leaves, 50 pairs; `test/circuits/acceptance.at-01.log-1000.test.ts`) lives with the slow tests.
// The property is the same: consistency proofs the backend builds verify against its signed heads.
// `test/core/log.consistency.test.ts` runs the full-size case on the pure tree with a fake hash.
import { describe, expect, it } from 'vitest';
import { checkLogConsistency } from './log-consistency';

describe('AT-01 (backend, real hash, scaled)', () => {
  it('40 appended leaves, 20 random size pairs: every consistency proof verifies against the signed heads', async () => {
    const out = await checkLogConsistency({ leaves: 40, pairs: 20, inclusionSamples: 6, seed: 20261217 });
    expect(out.pairsChecked).toBe(20);
  }, 60_000);
});
