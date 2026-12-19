// Live check 2 (2026-12-18), bug 3: AT-10 (an answer within 10 s) failed for an idle customer, with answers taking 5 s to
// about 4 minutes. `usePoll` backs off to POLL_BACKOFF_MAX_MS and pauses when the page is hidden or the frame has had no
// input for POLL_IDLE_PAUSE_MS; input resumed a paused poll but not one sitting in a 60 s wait, and showing the page did
// nothing unless the poll had already paused. Now someone arriving (the page shown, the frame focused, a pointer or key)
// loads at once and restarts the backoff. Key-value reads are billed (B-53, B-61), so a frame nobody touches must poll
// exactly as before, a hidden page not at all, and steady input no faster than once per POLL_WAKE_AFTER_MS.
// No DOM here: `window` and `document` are stand-ins with only what the loop reads, on fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_BACKOFF_MAX_MS, POLL_IDLE_PAUSE_MS, POLL_WAKE_AFTER_MS } from '../../packages/core/src/config';
import { startPoll } from '../../static/shared/hooks';

vi.mock('../../static/shared/bridge', () => ({ readFrameContext: vi.fn() })); // hooks.ts imports the Forge bridge

const T0 = 1_800_000_000_000;
const page = Object.assign(new EventTarget(), { hidden: false });
const frame = Object.assign(new EventTarget(), {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout> | undefined) => { clearTimeout(id); },
});
const setHidden = (hidden: boolean): void => {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
};
const input = (name = 'pointermove'): void => {
  frame.dispatchEvent(new Event(name));
};
const at = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(T0 + ms - Date.now());
};

/** A poll whose answer never changes, as an inbox with no new question. Returns the times (from T0) it loaded. */
function poll(intervalMs = 2000): { loads: number[]; stop: () => void } {
  const loads: number[] = [];
  const stop = startPoll(() => () => (loads.push(Date.now() - T0), Promise.resolve('same')), intervalMs, { data: () => undefined, error: () => undefined });
  return { loads, stop };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  page.hidden = false;
  vi.stubGlobal('window', frame);
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a frame nobody touches polls exactly as before (B-53)', () => {
  it('backs off to POLL_BACKOFF_MAX_MS and stops after POLL_IDLE_PAUSE_MS', async () => {
    const { loads, stop } = poll();
    await at(POLL_IDLE_PAUSE_MS + 30 * 60_000);
    const expected = [0, 2000, 6000, 14_000, 30_000, 62_000];
    for (let t = 62_000 + POLL_BACKOFF_MAX_MS; t <= POLL_IDLE_PAUSE_MS; t += POLL_BACKOFF_MAX_MS) expected.push(t);
    expect(loads).toEqual(expected);
    stop();
  });

  it('a hidden page does not poll, whatever input arrives', async () => {
    const { loads, stop } = poll();
    await at(1000);
    setHidden(true);
    for (let t = 2000; t < 30 * 60_000; t += 15_000) {
      await at(t);
      input('pointerdown');
      input('focus');
    }
    expect(loads).toEqual([0]);
    stop();
  });
});

describe('someone arriving at the frame loads at once and restarts the backoff (live check 2, bug 3)', () => {
  it('input during a 60 s wait', async () => {
    const { loads, stop } = poll();
    await at(200_000); // last load at 182 s, the next not before 242 s
    expect(loads.at(-1)).toBe(182_000);
    input();
    await at(200_000);
    expect(loads.at(-1)).toBe(200_000);
    await at(204_000);
    expect(loads.at(-1)).toBe(204_000); // the backoff starts over from the caller's interval, not from 60 s
    stop();
  });

  it('the page shown again before the waiting poll found it hidden', async () => {
    const { loads, stop } = poll();
    await at(190_000);
    setHidden(true);
    await at(200_000);
    setHidden(false);
    await at(200_000);
    expect(loads.at(-1)).toBe(200_000);
    stop();
  });

  it('the page shown again after the poll paused', async () => {
    const { loads, stop } = poll();
    await at(190_000);
    setHidden(true);
    await at(300_000); // the 242 s poll found the page hidden and paused
    expect(loads.at(-1)).toBe(182_000);
    setHidden(false);
    await at(300_000);
    expect(loads.at(-1)).toBe(300_000);
    stop();
  });

  it('the frame focused, and input after the idle pause', async () => {
    const { loads, stop } = poll();
    await at(100_000);
    input('focus');
    await at(100_000);
    expect(loads.at(-1)).toBe(100_000);
    await at(POLL_IDLE_PAUSE_MS + 200_000);
    const paused = loads.length;
    await at(POLL_IDLE_PAUSE_MS + 300_000);
    expect(loads).toHaveLength(paused);
    input('keydown');
    await at(POLL_IDLE_PAUSE_MS + 300_000);
    expect(loads.at(-1)).toBe(POLL_IDLE_PAUSE_MS + 300_000);
    stop();
  });
});

describe('what waking costs', () => {
  it('a wake can only help if it comes sooner than the backoff cap', () => {
    expect(POLL_WAKE_AFTER_MS).toBeLessThan(POLL_BACKOFF_MAX_MS);
  });

  it('steady input loads no more than once per POLL_WAKE_AFTER_MS beyond the backoff it restarts', async () => {
    const { loads, stop } = poll();
    await at(200_000);
    const before = loads.length;
    for (let t = 200_000; t <= 320_000; t += 100) {
      await at(t);
      input();
    }
    const wakes = loads.slice(before);
    // Two minutes of a pointer moving. Each wake restarts the backoff (4 s, 8 s, ...), and a wake comes no sooner than
    // POLL_WAKE_AFTER_MS after the last load: with 10 s, three loads every 22 s (17 here), against 60 at the 2 s interval
    // and 2 with no wake at all.
    expect(wakes.length).toBeLessThanOrEqual((2 * 120_000) / POLL_WAKE_AFTER_MS);
    for (let i = 1; i < wakes.length; i++) expect((wakes[i] ?? 0) - (wakes[i - 1] ?? 0)).toBeGreaterThanOrEqual(4000);
    stop();
  });

  it('input never polls a slow caller faster than its own interval', async () => {
    const { loads, stop } = poll(60_000);
    for (let t = 0; t <= 300_000; t += 1000) {
      await at(t);
      input();
    }
    expect(loads).toEqual([0, 60_000, 120_000, 180_000, 240_000, 300_000]);
    stop();
  });

  it('a stopped poll loads nothing more, whatever arrives', async () => {
    const { loads, stop } = poll();
    stop();
    await at(100_000);
    input();
    setHidden(true);
    setHidden(false);
    await at(200_000);
    expect(loads).toEqual([0]);
  });
});

// Live check 3 (2026-12-19), N2: a touch less than POLL_WAKE_AFTER_MS after the last load was dropped, and the backoff timer
// (up to 60 s) kept running: one AT-10 run took 66 s. The touch now brings the next load to the moment the guard ends.
describe('a touch soon after a load is kept for when the guard ends (live check 3, N2)', () => {
  it('a touch 3 s after a load brings the next load to 10 s after it, and restarts the backoff', async () => {
    const { loads, stop } = poll();
    await at(185_000); // last load at 182 s, the next not before 242 s
    input();
    await at(182_000 + POLL_WAKE_AFTER_MS - 1);
    expect(loads.at(-1)).toBe(182_000);
    await at(182_000 + POLL_WAKE_AFTER_MS);
    expect(loads.at(-1)).toBe(182_000 + POLL_WAKE_AFTER_MS);
    await at(182_000 + POLL_WAKE_AFTER_MS + 4000);
    expect(loads.at(-1)).toBe(182_000 + POLL_WAKE_AFTER_MS + 4000); // 2 s interval doubled once, not 60 s
    stop();
  });

  it('a touch while a load is under way is kept too', async () => {
    const loads: number[] = [];
    const slow = (): Promise<string> => {
      loads.push(Date.now() - T0);
      return new Promise((resolve) => { setTimeout(() => { resolve('same'); }, 1500); });
    };
    const stop = startPoll(() => slow, 2000, { data: () => undefined, error: () => undefined });
    await at(100_000);
    const seen = loads.length;
    for (let t = 100_000; loads.length === seen; t += 100) await at(t); // until the next load begins
    const last = loads.at(-1) ?? 0;
    input(); // that load is still running
    await at(last + POLL_WAKE_AFTER_MS - 1);
    expect(loads.at(-1)).toBe(last);
    await at(last + POLL_WAKE_AFTER_MS);
    expect(loads.at(-1)).toBe(last + POLL_WAKE_AFTER_MS);
    stop();
  });

  it('a touch never brings a load sooner than the guard, and nobody touching changes nothing', async () => {
    const { loads, stop } = poll();
    await at(14_500); // loads at 0, 2, 6 and 14 s
    input();
    await at(14_000 + POLL_WAKE_AFTER_MS - 1);
    expect(loads).toEqual([0, 2000, 6000, 14_000]);
    await at(30_000);
    expect(loads).toEqual([0, 2000, 6000, 14_000, 14_000 + POLL_WAKE_AFTER_MS, 28_000]);
    stop();
  });
});
