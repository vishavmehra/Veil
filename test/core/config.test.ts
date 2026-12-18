import { describe, expect, it } from 'vitest';
import * as config from '@veil/core';
import {
  AGENT_FREE_COST_FLOOR,
  BIG,
  BUDGET_WARN_FRACTION,
  COST_BOUND_BITS,
  COST_EXISTS_BITS,
  COST_PUBLIC_BITS,
  COST_SAME_BITS,
  DEFAULT_RELATIONSHIP_BUDGET_BITS,
  DEFAULT_TICKET_BUDGET_BITS,
  DURATION_BITS,
  EVAL_TIMEOUT_MS,
  HEARTBEAT_MS,
  LADDER_DAYS,
  MAX_BUCKETS,
  MAX_EDGES,
  MAX_GROUPS,
  MAX_TASKS,
  MAX_TICKET_BUDGET_BITS,
  SEALED_BUDGET_BITS,
  STRING_FIELD_TRUNC_BITS,
  TICK_MS,
} from '@veil/core';

// Invariants that docs/config-thresholds.md states about its own values (safe ranges and §9 relations).

describe('config: budgets and costs (config-thresholds §2)', () => {
  it('budgets are positive and ordered', () => {
    expect(DEFAULT_TICKET_BUDGET_BITS).toBeGreaterThan(0);
    expect(DEFAULT_TICKET_BUDGET_BITS).toBeLessThanOrEqual(MAX_TICKET_BUDGET_BITS);
    expect(DEFAULT_RELATIONSHIP_BUDGET_BITS).toBeGreaterThan(0);
  });

  it('guarantee values sit inside their documented safe ranges', () => {
    expect(DEFAULT_TICKET_BUDGET_BITS).toBeGreaterThanOrEqual(8);
    expect(DEFAULT_TICKET_BUDGET_BITS).toBeLessThanOrEqual(32);
    expect(MAX_TICKET_BUDGET_BITS).toBeGreaterThanOrEqual(32);
    expect(MAX_TICKET_BUDGET_BITS).toBeLessThanOrEqual(64);
    expect(DEFAULT_RELATIONSHIP_BUDGET_BITS).toBeGreaterThanOrEqual(32);
    expect(DEFAULT_RELATIONSHIP_BUDGET_BITS).toBeLessThanOrEqual(128);
    expect(MAX_BUCKETS).toBeGreaterThanOrEqual(2);
    expect(MAX_BUCKETS).toBeLessThanOrEqual(8);
    expect(MAX_GROUPS).toBeGreaterThanOrEqual(1);
    expect(MAX_GROUPS).toBeLessThanOrEqual(8);
  });

  it('single-value guarantee constants hold their only safe value', () => {
    expect(SEALED_BUDGET_BITS).toBe(0);
    expect(COST_EXISTS_BITS).toBe(1);
    expect(COST_SAME_BITS).toBe(1);
    expect(COST_PUBLIC_BITS).toBe(0);
    expect(STRING_FIELD_TRUNC_BITS).toBe(248);
  });
});

describe('config: release timing (config-thresholds §3)', () => {
  it('evaluation times out before the tick', () => {
    expect(EVAL_TIMEOUT_MS).toBeLessThan(TICK_MS);
  });

  it('tick is within its safe range', () => {
    expect(TICK_MS).toBeGreaterThanOrEqual(1_000);
    expect(TICK_MS).toBeLessThanOrEqual(5_000);
  });
});

describe('config: schedule bound (config-thresholds §5)', () => {
  it('ladder is strictly increasing positive integers', () => {
    expect(LADDER_DAYS.length).toBeGreaterThan(0);
    expect(LADDER_DAYS.every((d) => Number.isInteger(d) && d > 0)).toBe(true);
    LADDER_DAYS.forEach((d, i) => {
      if (i > 0) expect(d).toBeGreaterThan(LADDER_DAYS[i - 1] ?? Infinity);
    });
  });

  it('ladder rung count (finite rungs plus "beyond") is within 6 to 12', () => {
    const rungs = LADDER_DAYS.length + 1;
    expect(rungs).toBeGreaterThanOrEqual(6);
    expect(rungs).toBeLessThanOrEqual(12);
  });

  it('bound cost is ceil(log2(rungs))', () => {
    expect(COST_BOUND_BITS).toBe(Math.ceil(Math.log2(LADDER_DAYS.length + 1)));
  });

  it('BIG exceeds the largest representable sum of two durations', () => {
    expect(BIG).toBe(2 ** 17);
    expect(BIG).toBeGreaterThan(2 * (2 ** DURATION_BITS - 1));
  });

  it('circuit sizes are positive integers', () => {
    expect(Number.isInteger(MAX_TASKS) && MAX_TASKS > 0).toBe(true);
    expect(Number.isInteger(MAX_EDGES) && MAX_EDGES > 0).toBe(true);
  });

  it('heartbeat is within its safe range', () => {
    expect(HEARTBEAT_MS).toBeGreaterThanOrEqual(14_400_000);
    expect(HEARTBEAT_MS).toBeLessThanOrEqual(604_800_000);
  });
});

describe('config: fractions (config-thresholds §7, §8)', () => {
  it('stay inside their safe ranges', () => {
    expect(AGENT_FREE_COST_FLOOR).toBeGreaterThanOrEqual(0.1);
    expect(AGENT_FREE_COST_FLOOR).toBeLessThanOrEqual(1);
    expect(BUDGET_WARN_FRACTION).toBeGreaterThanOrEqual(0.5);
    expect(BUDGET_WARN_FRACTION).toBeLessThanOrEqual(0.9);
  });
});

describe('config: every exported number is positive or an allowed zero', () => {
  it('has no negative or non-finite value', () => {
    for (const [name, value] of Object.entries(config)) {
      if (typeof value === 'number') {
        expect(Number.isFinite(value), name).toBe(true);
        expect(value, name).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
