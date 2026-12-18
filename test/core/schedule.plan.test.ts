import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import type { Edge, Task } from '../../packages/core/src/types/schedule';

const task = (idx: number, durationDays: number, active: 0 | 1 = 1): Task => ({ idx, durationDays, assignee: 0, active });
const edge = (from: number, to: number, active: 0 | 1 = 1): Edge => ({ from, to, active });

function finishOf(tasks: Task[], edges: Edge[], m: number): number[] {
  const r = planSchedule(tasks, edges, m);
  if ('error' in r) throw new Error(`unexpected ${r.error}`);
  return r.finish;
}

describe('planSchedule: examples', () => {
  it('chain, diamond and parallel branches', () => {
    expect(finishOf([task(0, 2), task(1, 3), task(2, 4)], [edge(0, 1), edge(1, 2)], 2)).toEqual([2, 5, 9]);
    // diamond: 0 -> 1 -> 3 and 0 -> 2 -> 3; the longer branch decides
    const diamond = finishOf([task(0, 1), task(1, 5), task(2, 2), task(3, 1)], [edge(0, 1), edge(0, 2), edge(1, 3), edge(2, 3)], 3);
    expect(diamond).toEqual([1, 6, 3, 7]);
  });

  it('inactive tasks finish at 0 and inactive edges are ignored', () => {
    const tasks = [task(0, 4), task(1, 4), task(2, 0, 0)];
    expect(finishOf(tasks, [edge(0, 1, 0), edge(0, 0, 0)], 1)).toEqual([4, 4, 0]);
  });

  it('handles edges listed before their tasks in index order', () => {
    expect(finishOf([task(0, 1), task(1, 1), task(2, 1)], [edge(2, 1), edge(1, 0)], 0)).toEqual([3, 2, 1]);
  });

  it('reports a cycle, a self-loop and a zero-duration cycle', () => {
    const ts = [task(0, 1), task(1, 1), task(2, 1)];
    expect(planSchedule(ts, [edge(0, 1), edge(1, 2), edge(2, 0)], 2)).toEqual({ error: 'cycle' });
    expect(planSchedule(ts, [edge(1, 1)], 1)).toEqual({ error: 'cycle' });
    expect(planSchedule([task(0, 0), task(1, 0)], [edge(0, 1), edge(1, 0)], 0)).toEqual({ error: 'cycle' });
  });

  it('reports a cycle even when it is not upstream of the milestone', () => {
    const ts = [task(0, 1), task(1, 1), task(2, 1)];
    expect(planSchedule(ts, [edge(1, 2), edge(2, 1)], 0)).toEqual({ error: 'cycle' });
  });

  it('rejects an out-of-range or inactive milestone and bad edges', () => {
    const ts = [task(0, 1), task(1, 1, 0)];
    expect(planSchedule(ts, [], 5)).toEqual({ error: 'bad-milestone' });
    expect(planSchedule(ts, [], -1)).toEqual({ error: 'bad-milestone' });
    expect(planSchedule(ts, [], 1)).toEqual({ error: 'bad-milestone' });
    expect(planSchedule(ts, [edge(0, 9)], 0)).toEqual({ error: 'bad-edge' });
    expect(planSchedule(ts, [edge(0, 1)], 0)).toEqual({ error: 'bad-edge' }); // active edge into an inactive task
    expect(planSchedule(ts, [edge(0, 9, 0)], 0)).toEqual({ error: 'bad-edge' }); // the circuit range-checks inactive edges too
  });
});

interface Dag {
  tasks: Task[];
  edges: Edge[]; // in index space (shuffled)
  rankDur: number[];
  rankEdges: [number, number][]; // a < b, deduplicated
  perm: number[]; // rank -> index
}

const dagArb: fc.Arbitrary<Dag> = fc.integer({ min: 2, max: 14 }).chain((n) =>
  fc.record({
    durations: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: n, maxLength: n }),
    raw: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 40 }),
    perm: fc.shuffledSubarray(Array.from({ length: n }, (_, i) => i), { minLength: n, maxLength: n }),
    pad: fc.integer({ min: 0, max: 3 }),
  }).map(({ durations, raw, perm, pad }) => {
    const seen = new Set<string>();
    const rankEdges: [number, number][] = [];
    for (const [x, y] of raw) {
      const [a, b] = x < y ? [x, y] : [y, x];
      if (a === b || seen.has(`${a}:${b}`)) continue;
      seen.add(`${a}:${b}`);
      rankEdges.push([a, b]);
    }
    const tasks: Task[] = Array.from({ length: n + pad }, (_, i) => task(i, 0, 0));
    durations.forEach((d, r) => {
      const idx = perm[r] as number;
      tasks[idx] = task(idx, d);
    });
    const edges = rankEdges.map(([a, b]) => edge(perm[a] as number, perm[b] as number));
    for (let i = 0; i < pad; i++) edges.push(edge(0, 0, 0));
    return { tasks, edges, rankDur: durations, rankEdges, perm };
  }),
);

/** Independent reference: memoised depth-first longest path over ranks. */
function reference(d: Dag): number[] {
  const memo = new Map<number, number>();
  const longest = (r: number): number => {
    const known = memo.get(r);
    if (known !== undefined) return known;
    const preds = d.rankEdges.filter(([, b]) => b === r).map(([a]) => longest(a));
    const v = (d.rankDur[r] ?? 0) + Math.max(0, ...preds);
    memo.set(r, v);
    return v;
  };
  return d.rankDur.map((_, r) => longest(r));
}

describe('planSchedule: properties', () => {
  it('finish times are the longest paths, whatever the index order', async () => {
    await fc.assert(
      fc.property(dagArb, (d) => {
        const finish = finishOf(d.tasks, d.edges, d.perm[0] as number);
        const ref = reference(d);
        ref.forEach((v, r) => expect(finish[d.perm[r] as number]).toBe(v));
        d.tasks.forEach((t, i) => {
          if (t.active === 0) expect(finish[i]).toBe(0);
        });
      }),
    );
  });

  it('finish is at least the sum of durations on any path', async () => {
    await fc.assert(
      fc.property(dagArb, fc.array(fc.nat(), { maxLength: 20 }), (d, choices) => {
        const finish = finishOf(d.tasks, d.edges, d.perm[0] as number);
        let node = (choices[0] ?? 0) % d.rankDur.length;
        let sum = d.rankDur[node] ?? 0;
        expect(finish[d.perm[node] as number] ?? -1).toBeGreaterThanOrEqual(sum);
        for (const c of choices.slice(1)) {
          const out = d.rankEdges.filter(([a]) => a === node);
          if (out.length === 0) break;
          node = (out[c % out.length] as [number, number])[1];
          sum += d.rankDur[node] ?? 0;
          expect(finish[d.perm[node] as number] ?? -1).toBeGreaterThanOrEqual(sum);
        }
      }),
    );
  });

  it('satisfies the circuit inequalities on every edge', async () => {
    await fc.assert(
      fc.property(dagArb, (d) => {
        const finish = finishOf(d.tasks, d.edges, d.perm[0] as number);
        for (const e of d.edges) {
          if (e.active === 0) continue;
          expect(finish[e.to] ?? -1).toBeGreaterThanOrEqual((finish[e.from] ?? 0) + (d.tasks[e.to]?.durationDays ?? 0));
        }
      }),
    );
  });

  it('detects a cycle however it is hidden in the graph', async () => {
    await fc.assert(
      fc.property(dagArb, (d) => {
        const [a, b] = d.rankEdges[0] ?? [0, 1];
        const from = d.perm[a] as number;
        const to = d.perm[b] as number;
        const edges = [...d.edges, edge(from, to), edge(to, from)];
        expect(planSchedule(d.tasks, edges, d.perm[0] as number)).toEqual({ error: 'cycle' });
      }),
    );
  });
});
