// AT-01 at the acceptance size, on the backend's own log: 1,000 random leaves appended through `appendToLog` with the real
// Poseidon hash, then consistency proofs for 50 random size pairs, each checked against the two signed heads. About a
// minute and a half, so it runs with `npm run test:circuits`, not `npm run check` (the same check at 40 leaves runs there:
// `test/acceptance/at-01.log-consistency-real-hash.test.ts`).
import { describe, expect, it } from 'vitest';
import { checkLogConsistency } from '../acceptance/log-consistency';

describe('AT-01 at full size (real Poseidon)', () => {
  it('1,000 appended leaves, 50 random size pairs: every consistency proof verifies against the signed heads', async () => {
    const out = await checkLogConsistency({ leaves: 1000, pairs: 50, inclusionSamples: 5, seed: 20261217 });
    expect(out.pairsChecked).toBe(50);
  }, 600_000);
});
