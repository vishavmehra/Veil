// Witness input for the schedule-bound circuit: a random DAG with longest-path finish times.
import { poseidon16 } from 'poseidon-lite';

// Small seeded PRNG so the DAG is reproducible. Not for secrets.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Same chain as PoseidonChain in circuits/schedule.circom.
export function commit(salt, values) {
  let h = salt;
  for (let k = 0; k * 15 < values.length; k++) {
    const block = values.slice(15 * k, 15 * k + 15).map(BigInt);
    while (block.length < 15) block.push(0n);
    h = poseidon16([h, ...block]);
  }
  return h;
}

export function makeInput(maxTasks, maxEdges, seed = 1) {
  const rand = mulberry32(seed);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

  // Every slot active: no zero padding, so the witness is the costly case.
  const duration = Array.from({ length: maxTasks }, () => int(1, 10));
  const active = Array(maxTasks).fill(1);

  // Tasks are numbered in topological order; each edge goes from a lower to a higher index.
  const seen = new Set();
  const edgeFrom = [];
  const edgeTo = [];
  while (edgeFrom.length < maxEdges) {
    const a = int(0, maxTasks - 1);
    const b = int(0, maxTasks - 1);
    if (a === b || seen.has(Math.min(a, b) * maxTasks + Math.max(a, b))) continue;
    seen.add(Math.min(a, b) * maxTasks + Math.max(a, b));
    edgeFrom.push(Math.min(a, b));
    edgeTo.push(Math.max(a, b));
  }
  const edgeActive = Array(maxEdges).fill(1);

  // Longest-path finish times (technical-doc §5.9).
  const preds = Array.from({ length: maxTasks }, () => []);
  edgeFrom.forEach((u, e) => preds[edgeTo[e]].push(u));
  const finish = Array(maxTasks).fill(0);
  for (let v = 0; v < maxTasks; v++) {
    finish[v] = duration[v] + Math.max(0, ...preds[v].map((u) => finish[u]));
  }

  const milestoneIdx = maxTasks - 1;
  const boundDays = Math.ceil(finish[milestoneIdx] / 10) * 10; // stand-in for the ladder

  // Salt from the CSPRNG; 31 bytes keeps it below the BN254 field modulus.
  const salt = BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString('hex'));

  const values = [];
  for (let i = 0; i < maxTasks; i++) values.push(duration[i], active[i]);
  for (let e = 0; e < maxEdges; e++) values.push(edgeFrom[e], edgeTo[e], edgeActive[e]);

  return {
    commitment: commit(salt, values).toString(),
    milestoneIdx,
    boundDays,
    duration,
    active,
    edgeFrom,
    edgeTo,
    edgeActive,
    finish,
    salt: salt.toString(),
  };
}
