import { describe, expect, it, vi } from 'vitest';
import { POLL_BACKOFF_MAX_MS, POLL_IDLE_PAUSE_MS } from '../../packages/core/src/config';
import { nextPollDelay } from '../../static/shared/hooks';

vi.mock('../../static/shared/bridge', () => ({ readFrameContext: vi.fn() })); // hooks.ts imports the Forge bridge

// Polls are resolver calls and billed Forge key-value reads (2026-12-18: the development app used up its free monthly
// allowance with frames left open). An unchanged answer must slow the poll down, and a change must bring it back.
describe('nextPollDelay', () => {
  it('doubles while nothing changes, up to the cap', () => {
    let d = 2000;
    const seen: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      d = nextPollDelay(d, 2000, false);
      seen.push(d);
    }
    expect(seen.slice(0, 4)).toEqual([4000, 8000, 16000, 32000]);
    expect(Math.max(...seen)).toBe(POLL_BACKOFF_MAX_MS);
  });

  it('returns to the base interval when the answer changes', () => {
    expect(nextPollDelay(POLL_BACKOFF_MAX_MS, 3000, true)).toBe(3000);
  });

  it('never waits less than a caller interval that is already above the cap', () => {
    expect(nextPollDelay(120_000, 120_000, false)).toBe(120_000);
  });

  it('pauses only after a long idle time, well above the backoff cap', () => {
    expect(POLL_IDLE_PAUSE_MS).toBeGreaterThan(POLL_BACKOFF_MAX_MS);
  });
});
