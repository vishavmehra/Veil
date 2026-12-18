import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_ANSWERS_PER_TICK, TICK_MS } from '../../packages/core/src/config';
import { EMPTY_QUEUE, enqueue, nextTickAt, releaseDue } from '../../packages/core/src/gate/ticks';
import type { ReleaseQueue } from '../../packages/core/src/gate/ticks';
import type { Answer } from '../../packages/core/src/types/answer';

const answer = (n: number): Answer => ({ probeId: `p${n}`, value: n % 2 === 0, costBits: 0, tick: -1 });
const queueOf = (n: number): ReleaseQueue => Array.from({ length: n }, (_, i) => i).reduce((q, i) => enqueue(q, answer(i)), EMPTY_QUEUE);

describe('releaseDue', () => {
  it('releases nothing from an empty queue', () => {
    const r = releaseDue(EMPTY_QUEUE, 5_000, TICK_MS, MAX_ANSWERS_PER_TICK);
    expect(r.released).toEqual([]);
    expect(r.tick).toBe(2);
  });

  it('releases at most maxPerTick answers per tick, oldest first, and stamps the tick index', () => {
    const r = releaseDue(queueOf(6), 4_000, 2_000, 4);
    expect(r.released.map((a) => a.probeId)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(r.released.every((a) => a.tick === 2)).toBe(true);
    expect(r.queue.pending.map((a) => a.probeId)).toEqual(['p4', 'p5']);
  });

  it('the rest wait for the next tick', () => {
    const first = releaseDue(queueOf(6), 4_000, 2_000, 4);
    const same = releaseDue(first.queue, 4_500, 2_000, 4); // same tick: nothing more
    expect(same.released).toEqual([]);
    expect(same.queue).toBe(first.queue);
    const next = releaseDue(first.queue, 6_000, 2_000, 4);
    expect(next.released.map((a) => a.probeId)).toEqual(['p4', 'p5']);
    expect(next.released.every((a) => a.tick === 3)).toBe(true);
    expect(next.queue.pending).toEqual([]);
  });

  it('an answer that arrives after the tick was served waits for the next one, however early it was evaluated', () => {
    const empty = releaseDue(EMPTY_QUEUE, 4_100, 2_000, 4);
    const late = enqueue(empty.queue, answer(9));
    expect(releaseDue(late, 4_900, 2_000, 4).released).toEqual([]);
    expect(releaseDue(late, 6_000, 2_000, 4).released.map((a) => a.probeId)).toEqual(['p9']);
  });

  it('never releases for a tick that is not later than the last one (a clock that steps back)', () => {
    const served = releaseDue(queueOf(2), 10_000, 2_000, 4);
    const back = releaseDue(enqueue(served.queue, answer(7)), 6_000, 2_000, 4);
    expect(back.released).toEqual([]);
  });

  it('does not modify the queue it is given', () => {
    const q = queueOf(3);
    const snapshot = structuredClone(q);
    releaseDue(q, 2_000, 2_000, 1);
    enqueue(q, answer(8));
    expect(q).toEqual(snapshot);
  });

  it('keeps the answer values untouched (only the tick is stamped)', () => {
    const r = releaseDue(queueOf(1), 2_000, 2_000, 4);
    expect(r.released[0]).toEqual({ ...answer(0), tick: 1 });
  });

  it('rejects arguments that would make the cadence meaningless', () => {
    expect(() => releaseDue(EMPTY_QUEUE, -1, 2_000, 4)).toThrow(RangeError);
    expect(() => releaseDue(EMPTY_QUEUE, Number.NaN, 2_000, 4)).toThrow(RangeError);
    expect(() => releaseDue(EMPTY_QUEUE, 0, 0, 4)).toThrow(RangeError);
    expect(() => releaseDue(EMPTY_QUEUE, 0, 2_000, 0)).toThrow(RangeError);
    expect(() => releaseDue(EMPTY_QUEUE, 0, 2_000, 1.5)).toThrow(RangeError);
  });

  it('property: over any series of polls, no tick releases more than maxPerTick and every answer leaves exactly once, in order', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 3000 })), { minLength: 1, maxLength: 40 }),
        fc.integer({ min: 1, max: 6 }),
        (steps, maxPerTick) => {
          let q = EMPTY_QUEUE;
          let now = 0;
          let next = 0;
          const out: Answer[] = [];
          for (const [arrivals, dt] of steps) {
            for (let i = 0; i < arrivals; i++) q = enqueue(q, answer(next++));
            now += dt;
            const r = releaseDue(q, now, 2_000, maxPerTick);
            q = r.queue;
            expect(r.released.length).toBeLessThanOrEqual(maxPerTick);
            out.push(...r.released);
          }
          const perTick = new Map<number, number>();
          for (const a of out) perTick.set(a.tick, (perTick.get(a.tick) ?? 0) + 1);
          for (const n of perTick.values()) expect(n).toBeLessThanOrEqual(maxPerTick);
          expect(out.map((a) => a.probeId)).toEqual(Array.from({ length: out.length }, (_, i) => `p${i}`));
          expect(out.length + q.pending.length).toBe(next);
        },
      ),
    );
  });
});

describe('nextTickAt', () => {
  it('is the first boundary strictly after now', () => {
    expect(nextTickAt(0, 2_000)).toBe(2_000);
    expect(nextTickAt(1_999, 2_000)).toBe(2_000);
    expect(nextTickAt(2_000, 2_000)).toBe(4_000);
  });
});
