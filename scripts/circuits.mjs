// The schedule-bound circuits the build knows, in one table, and which one the app ships. Read by build-circuits,
// stage-prover-assets and the ceremony scripts, so each circuit's files are named in one place.
// The shipped circuit is BOUND_CIRCUIT in packages/core/src/config.ts (P1 item 3); the scripts default to it.
import fs from 'node:fs';
import path from 'node:path';

/**
 * Per circuit: its main file (circuits/<main>.circom), the base name of its proving files in circuits/build/
 * (<out>.wasm, <out>_final.zkey), its committed key and id, the ceremony marker that stops build:circuits from replacing a
 * ceremony key, the constant in src/store/vkey.ts that pins its id, and the 8-task / 16-edge instance a rehearsal uses.
 */
export const CIRCUITS = Object.freeze({
  parallel: Object.freeze({
    main: 'schedule_bound_main',
    out: 'schedule_bound',
    vkey: 'vkey.json',
    id: 'circuitId.txt',
    marker: 'ceremony.json',
    pin: 'PINNED_CIRCUIT_ID',
    rehearsalMain: 'test/circuits/schedule_8_16.circom',
  }),
  staffed: Object.freeze({
    main: 'schedule_bound_staffed_main',
    out: 'schedule_bound_staffed',
    vkey: 'vkey_staffed.json',
    id: 'circuitId_staffed.txt',
    marker: 'ceremony_staffed.json',
    pin: 'PINNED_STAFFED_CIRCUIT_ID',
    rehearsalMain: 'test/circuits/schedule_staffed_8_16.circom',
  }),
});

/** The table row for `name`; throws on a name that is not a circuit. */
export function circuitFiles(name) {
  const c = Object.hasOwn(CIRCUITS, name) ? CIRCUITS[name] : undefined;
  if (c === undefined) throw new Error(`unknown circuit "${name}"; use one of ${Object.keys(CIRCUITS).join(', ')}`);
  return c;
}

const SHIPPED = /export const BOUND_CIRCUIT: BoundCircuit = '([a-z]+)';/;

/** The circuit the app under `root` ships: BOUND_CIRCUIT as written in its packages/core/src/config.ts. */
export function shippedCircuit(root) {
  const config = path.join(root, 'packages', 'core', 'src', 'config.ts');
  const name = fs.existsSync(config) ? SHIPPED.exec(fs.readFileSync(config, 'utf8'))?.[1] : undefined;
  if (name === undefined) throw new Error(`${config}: no BOUND_CIRCUIT line`);
  circuitFiles(name);
  return name;
}
