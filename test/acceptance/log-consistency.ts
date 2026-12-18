// Shared body of the AT-01 backend runs (not a test file). It builds a log through `appendToLog` with the real Poseidon
// hash, signs heads at chosen sizes while the log grows, and checks random size pairs: the consistency proof the backend
// builds must verify against the two SIGNED heads of those sizes, and fail against any other root. The same code runs
// at 1,000 leaves and 50 pairs (the acceptance numbers, in `test/circuits/` because real Poseidon takes about a
// minute and a half there) and at a small size in `npm run check`.
import { rootOf, verifyConsistency, verifyInclusion } from '@veil/core';
import type { Leaf } from '@veil/core';
import { hashNode } from '@veil/crypto';
import { expect } from 'vitest';
import {
  appendToLog,
  consistencyFor,
  currentHead,
  digestOf,
  headAt,
  headSigOk,
  inclusionFor,
  leafAt,
  leafHashOf,
} from '../../src/resolvers/log';
import { siteIdentity } from '../../src/state/identity';
import { makeSite } from '../backend/harness';

const TYPES: Leaf['type'][] = ['issue.created', 'issue.transitioned', 'issue.estimate', 'issue.link', 'approval.added'];

/** A small fixed-seed generator: "random" pairs that are the same on every run, so a failure can be replayed. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LogRun {
  leaves: number;
  pairs: number;
  inclusionSamples: number;
  seed: number;
}

export async function checkLogConsistency(run: LogRun): Promise<{ pairsChecked: number }> {
  const { leaves: n, pairs, inclusionSamples, seed } = run;
  const site = makeSite('log');
  const next = rng(seed);
  const pick = (lo: number, hi: number): number => lo + Math.floor(next() * (hi - lo + 1));

  // Sizes at which a head is signed while the log grows: the pairs are drawn from these.
  const checkpoints = new Set<number>([1, n]);
  while (checkpoints.size < Math.min(n, 120)) checkpoints.add(pick(1, n));

  for (let i = 0; i < n; i++) {
    await appendToLog(site.deps, {
      type: TYPES[pick(0, TYPES.length - 1)] ?? 'issue.created',
      subject: `ACME-${pick(1, 400)}`,
      actorHash: digestOf(`actor-${pick(1, 30)}`),
      sourceAt: site.clock.now + i,
      sourceId: `chg-${i}`,
      digest: digestOf(`fields-${i}-${next()}`),
    });
    if (checkpoints.has(i + 1)) await currentHead(site.deps);
  }

  const sizes = [...checkpoints].sort((a, b) => a - b);
  const key = (await siteIdentity(site.deps)).signKeyHex;
  const finalHead = await currentHead(site.deps);
  expect(finalHead.size).toBe(n);
  expect(headSigOk(key, finalHead)).toBe(true);

  // The leaves are the ones appended, in order, and the signed roots are the roots of those leaves.
  const hashes: bigint[] = [];
  for (let seq = 0; seq < n; seq++) {
    const leaf = await leafAt(site.deps, seq);
    if (leaf === undefined) throw new Error(`leaf ${seq} is missing`);
    expect(leaf.seq).toBe(seq);
    hashes.push(leafHashOf(leaf));
  }
  for (const size of new Set([sizes[0] ?? 1, sizes[Math.floor(sizes.length / 2)] ?? 1, n])) {
    const head = await headAt(site.deps, size);
    expect(head, `head ${size}`).toBeDefined();
    if (head !== undefined) {
      expect(headSigOk(key, head)).toBe(true);
      expect(BigInt(head.root)).toBe(rootOf(hashes.slice(0, size), hashNode));
    }
  }

  let checked = 0;
  while (checked < pairs) {
    const a = sizes[pick(0, sizes.length - 1)] ?? 1;
    const b = sizes[pick(0, sizes.length - 1)] ?? 1;
    const [from, to] = a < b ? [a, b] : [b, a];
    if (from === to) continue;
    const headFrom = await headAt(site.deps, from);
    const headTo = await headAt(site.deps, to);
    if (headFrom === undefined || headTo === undefined) throw new Error(`no signed head at ${from} or ${to}`);
    expect(headSigOk(key, headFrom) && headSigOk(key, headTo)).toBe(true);
    const proof = await consistencyFor(site.deps, from, to);
    expect(verifyConsistency(BigInt(headFrom.root), BigInt(headTo.root), proof, hashNode), `${from} -> ${to}`).toBe(true);
    // The control that makes "verifies" mean something: the same proof against a different root does not.
    expect(verifyConsistency(BigInt(headFrom.root), BigInt(headTo.root) + 1n, proof, hashNode)).toBe(false);
    checked++;
  }

  for (let i = 0; i < inclusionSamples; i++) {
    const seq = pick(0, n - 1);
    const proof = await inclusionFor(site.deps, seq, n);
    expect(verifyInclusion(hashes[seq] ?? 0n, proof, BigInt(finalHead.root), hashNode), `leaf ${seq}`).toBe(true);
  }
  return { pairsChecked: checked };
}
