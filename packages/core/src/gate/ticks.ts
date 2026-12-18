// Release ticks (technical-doc §5.5). Evaluation time depends on data, so answers wait in a queue and leave only at
// tick boundaries, at most `maxPerTick` at a time. This removes fine-grained timing as a channel; which tick an
// answer leaves in stays visible and is documented as a residual channel. Pure: the caller passes the time in.
import type { Answer } from '../types/answer';

export interface ReleaseQueue {
  /** Answers waiting to leave, oldest first. */
  readonly pending: readonly Answer[];
  /** The last tick index at which a release was attempted, or -1. A tick offers one release opportunity. */
  readonly lastTick: number;
}

export const EMPTY_QUEUE: ReleaseQueue = { pending: [], lastTick: -1 };

export interface TickRelease {
  readonly queue: ReleaseQueue;
  /** Answers that leave now, with `tick` set to the tick index. */
  readonly released: readonly Answer[];
  readonly tick: number;
}

/** Add an answer behind the ones already waiting. Returns a new queue. */
export function enqueue(queue: ReleaseQueue, answer: Answer): ReleaseQueue {
  return { pending: [...queue.pending, answer], lastTick: queue.lastTick };
}

/** The first tick boundary strictly after `nowMs`, for a caller that schedules its timer. */
export function nextTickAt(nowMs: number, tickMs: number): number {
  return (Math.floor(nowMs / tickMs) + 1) * tickMs;
}

/**
 * Release what is due at the tick containing `nowMs`. The first call in a tick releases up to `maxPerTick` answers,
 * oldest first; later calls in the same tick release nothing. Call it from a timer aligned to tick boundaries.
 */
export function releaseDue(queue: ReleaseQueue, nowMs: number, tickMs: number, maxPerTick: number): TickRelease {
  if (!Number.isFinite(nowMs) || nowMs < 0) throw new RangeError('releaseDue: nowMs must be a non-negative number');
  if (!Number.isInteger(tickMs) || tickMs < 1) throw new RangeError('releaseDue: tickMs must be a positive integer');
  if (!Number.isInteger(maxPerTick) || maxPerTick < 1) throw new RangeError('releaseDue: maxPerTick must be a positive integer');
  const tick = Math.floor(nowMs / tickMs);
  if (tick <= queue.lastTick) return { queue, released: [], tick };
  const released = queue.pending.slice(0, maxPerTick).map((answer) => ({ ...answer, tick }));
  return { queue: { pending: queue.pending.slice(maxPerTick), lastTick: tick }, released, tick };
}
