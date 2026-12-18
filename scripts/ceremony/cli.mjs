// Phase-2 ceremony commands (docs/plans/p2-production-proof.md, runbook: docs/plans/p2-ceremony-switch.md).
//
// Which circuit: --circuit parallel|staffed on compile, init and install; default the one the app ships (BOUND_CIRCUIT in
// packages/core/src/config.ts). Names and files per circuit are in scripts/circuits.mjs.
//
// Coordinator, once:
//   npm run ceremony -- compile    [--circuit <name>] --out circuits/build/ceremony-compile   (--main <file> overrides the main)
//   npm run ceremony -- init       --dir <dir> --r1cs <file> --min-contributors 5 --min-beacon-exp 20 --beacon-rule "<how the beacon is fixed>"
// Per contributor, in turn:
//   npm run ceremony -- handoff    --dir <dir> --out <outbox>              (coordinator: the three files the contributor needs)
//   npm run ceremony -- contribute --dir <outbox> --name "<your name>"     (contributor, own machine; entropy: optional env VEIL_CEREMONY_ENTROPY)
//   npm run ceremony -- accept     --dir <dir> --from <returned outbox>    (coordinator: verifies the returned step, then takes it)
// Coordinator, at the end:
//   npm run ceremony -- beacon     --dir <dir> --beacon-hex <hex> --beacon-source "<where from>" --iterations-exp 20
//   npm run ceremony -- finalize   --dir <dir>
// Anyone:
//   npm run ceremony -- verify     --dir <dir>                              (an auditor; writes nothing)
// The switch (owner only, after the gates in the switch doc §4):
//   npm run ceremony -- install    --dir <dir> --compiled circuits/build/ceremony-compile [--circuit <name>] [--circuit-changed]
//
// Common: --ptau <file> (default circuits/ptau/powersOfTau28_hez_final_17.ptau, SHA-256 pinned in lib.mjs).
// contribute, accept and beacon verify the key they are given from scratch; --verify-from-init trusts circuit_0000.zkey in
// the folder (cheaper), --no-verify-input skips it for contribute and beacon (do not, unless you made the input yourself).
// finalize and verify apply the production policy; --rehearsal applies the rehearsal one (what ceremony:dry-run makes).
// install always applies the production policy and verifies from scratch: a rehearsal key can never be installed from here.
//
// Nothing here writes into circuits/build/ except `compile --out circuits/build/...` if you point it there, and `install`,
// which is the switch: it replaces the pinned key, the circuit id and the proving files in this working tree (see
// scripts/ceremony/install.mjs for the list), and changes no copy.
import console from 'node:console';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { circuitFiles, shippedCircuit } from '../circuits.mjs';
import { REHEARSAL_POLICY } from './dry-run.mjs';
import { installCeremonyKey } from './install.mjs';
import { PTAU, acceptContribution, applyBeacon, compileCircuit, contribute, finalizeCeremony, handoff, initCeremony, verifyCeremony } from './lib.mjs';
import { PRODUCTION_POLICY } from './transcript.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OPTIONS = {
  dir: { type: 'string' },
  ptau: { type: 'string' },
  r1cs: { type: 'string' },
  main: { type: 'string' },
  out: { type: 'string' },
  name: { type: 'string' },
  from: { type: 'string' },
  compiled: { type: 'string' },
  circuit: { type: 'string' },
  'with-init': { type: 'boolean' },
  'circuit-changed': { type: 'boolean' },
  'min-contributors': { type: 'string' },
  'min-beacon-exp': { type: 'string' },
  'beacon-rule': { type: 'string' },
  'beacon-hex': { type: 'string' },
  'beacon-source': { type: 'string' },
  'iterations-exp': { type: 'string' },
  'expect-ptau-sha256': { type: 'string' },
  'verify-from-init': { type: 'boolean' },
  'no-verify-input': { type: 'boolean' },
  rehearsal: { type: 'boolean' },
};

const need = (v, flag) => {
  if (v === undefined || v === '') throw new Error(`missing ${flag}`);
  return v;
};
const int = (v, flag) => {
  const n = Number(need(v, flag));
  if (!Number.isInteger(n)) throw new Error(`${flag} must be an integer`);
  return n;
};

async function main(argv) {
  const command = argv[0];
  const { values: a } = parseArgs({ args: argv.slice(1), options: OPTIONS, strict: true });
  const log = (l) => console.log(l);
  const ptau = path.resolve(a.ptau ?? path.join(ROOT, 'circuits', 'ptau', PTAU.file));
  const expectPtauSha256 = a['expect-ptau-sha256'] ?? PTAU.sha256;
  const verifyInput = a['no-verify-input'] ? 'none' : a['verify-from-init'] ? 'init' : 'scratch';
  const policy = a.rehearsal ? REHEARSAL_POLICY : PRODUCTION_POLICY;
  const circuit = a.circuit ?? shippedCircuit(ROOT);
  const c = circuitFiles(circuit);
  switch (command) {
    case 'compile': {
      const r = compileCircuit({ root: ROOT, main: a.main ?? `circuits/${c.main}.circom`, outDir: need(a.out, '--out'), log });
      log(`r1cs ${r.r1cs}\nwasm ${r.wasm}`);
      return 0;
    }
    case 'init': {
      const t = await initCeremony({
        dir: path.resolve(need(a.dir, '--dir')),
        r1cs: path.resolve(need(a.r1cs, '--r1cs')),
        ptau,
        circuitName: c.out,
        policy: {
          minContributors: int(a['min-contributors'], '--min-contributors'),
          minBeaconIterationsExp: int(a['min-beacon-exp'], '--min-beacon-exp'),
          beaconRule: need(a['beacon-rule'], '--beacon-rule'),
        },
        log,
      });
      log(`ceremony started with ${t.policy.minContributors} contributions required; publish the beacon rule now, before round one.`);
      return 0;
    }
    case 'handoff': {
      const out = path.resolve(need(a.out, '--out'));
      const files = handoff({ dir: path.resolve(need(a.dir, '--dir')), out, withInit: a['with-init'] === true });
      log(`${out}: ${files.join(', ')}. Send this folder to the next contributor; they return it after \`contribute\`.`);
      return 0;
    }
    case 'contribute':
      await contribute({ dir: path.resolve(need(a.dir, '--dir')), ptau, name: need(a.name, '--name'), entropy: process.env['VEIL_CEREMONY_ENTROPY'] ?? '', expectPtauSha256, verifyInput, log });
      log('Publish the text above yourself (your own page or repository), send this folder back to the coordinator, then delete the entropy you used.');
      return 0;
    case 'accept':
      if (a['no-verify-input']) throw new Error('accept always verifies the returned key');
      await acceptContribution({
        dir: path.resolve(need(a.dir, '--dir')),
        from: path.resolve(need(a.from, '--from')),
        ptau,
        expectPtauSha256,
        verifyMode: verifyInput === 'init' ? 'init' : 'scratch',
        log,
      });
      log('Check that the contributor published the same contribution hash on their own channel before the next one starts.');
      return 0;
    case 'beacon':
      await applyBeacon({
        dir: path.resolve(need(a.dir, '--dir')),
        ptau,
        beaconHex: need(a['beacon-hex'], '--beacon-hex'),
        beaconSource: need(a['beacon-source'], '--beacon-source'),
        iterationsExp: int(a['iterations-exp'], '--iterations-exp'),
        ...(a.name ? { name: a.name } : {}),
        expectPtauSha256,
        verifyInput,
        log,
      });
      return 0;
    case 'finalize': {
      const r = await finalizeCeremony({ dir: path.resolve(need(a.dir, '--dir')), ptau, expectPtauSha256, policy, log });
      log(`vkey.json written; circuitId ${r.circuitId}. Next: the switch checklist (docs/plans/p2-ceremony-switch.md).`);
      return 0;
    }
    case 'verify': {
      const r = await verifyCeremony({ dir: path.resolve(need(a.dir, '--dir')), ptau, expectPtauSha256, policy, log });
      return r.ok ? 0 : 1;
    }
    case 'install': {
      if (a.rehearsal || a['verify-from-init'] || a['no-verify-input']) throw new Error('install takes no --rehearsal or verify shortcut: production floors, verified from scratch');
      const r = await installCeremonyKey({
        root: ROOT,
        dir: path.resolve(need(a.dir, '--dir')),
        compiled: path.resolve(need(a.compiled, '--compiled')),
        ptau,
        expectPtauSha256,
        allowCircuitChange: a['circuit-changed'] === true,
        circuit,
        log,
      });
      log(
        [
          `Installed the ${r.circuit} circuit id ${r.circuitId} in this working tree (was ${r.previousCircuitId}). Not committed, not deployed.`,
          'Next (switch doc §5.2): VEIL_WRITE_EXAMPLES=1 npm run test:circuits -- verifier.examples; npm run test:circuits;',
          'npm run check; npm run build:ui; npm run build:verifier. The "not production-secure" label is unchanged: new words need the owner (switch doc §6).',
        ].join('\n'),
      );
      return 0;
    }
    default:
      console.error('usage: ceremony <compile|init|handoff|contribute|accept|beacon|finalize|verify|install> [options]; see the header of scripts/ceremony/cli.mjs');
      return 2;
  }
}

try {
  process.exit(await main(process.argv.slice(2)));
} catch (e) {
  console.error(`ceremony FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
