// Sanity check that the circuit is not vacuous: the valid input must give a witness, and
// one input per constraint group, each breaking only that group, must not.
// Usage: node check.mjs [size]   (default 16; run build.mjs first)
import fs from 'node:fs';
import * as snarkjs from 'snarkjs';
import { commit } from './input.mjs';

const n = Number(process.argv[2] ?? 16);
const wasm = `build/schedule_${n}_js/schedule_${n}.wasm`;
const valid = JSON.parse(fs.readFileSync(`build/input_${n}.json`, 'utf8'));

const recommit = (x) => {
  const values = [];
  for (let i = 0; i < n; i++) values.push(x.duration[i], x.active[i]);
  for (let e = 0; e < 2 * n; e++) values.push(x.edgeFrom[e], x.edgeTo[e], x.edgeActive[e]);
  x.commitment = commit(BigInt(x.salt), values).toString();
  return x;
};
const ms = valid.milestoneIdx;
const e0 = valid.edgeTo.findIndex((to) => to !== ms); // an edge not ending at the milestone

const cases = {
  valid: (x) => x,
  '1 commitment': (x) => ({ ...x, commitment: (BigInt(x.commitment) + 1n).toString() }),
  '2 finish < duration (task 0 has no predecessors)': (x) => ({
    ...x,
    finish: x.finish.map((f, i) => (i === 0 ? x.duration[0] - 1 : f)),
  }),
  '3 edge precedence': (x) => ({
    ...x,
    finish: x.finish.map((f, i) => (i === x.edgeTo[e0] ? x.finish[x.edgeFrom[e0]] : f)),
  }),
  '4 bound below finish': (x) => ({ ...x, boundDays: x.finish[ms] - 1 }),
  '5 milestone inactive (re-committed)': (x) => recommit({ ...x, active: x.active.map((a, i) => (i === ms ? 0 : a)) }),
};

let failed = false;
for (const [name, mutate] of Object.entries(cases)) {
  let ok = true;
  try {
    await snarkjs.wtns.calculate(mutate(structuredClone(valid)), wasm, { type: 'mem' });
  } catch {
    ok = false;
  }
  const pass = ok === (name === 'valid');
  failed ||= !pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: witness ${ok ? 'computed' : 'rejected'}`);
}
process.exit(failed ? 1 : 0);
