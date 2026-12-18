// One build recipe for the three Custom UI bundles (D-42). Each bundle's vite.config.ts calls this with its folder name.
// - `base: './'` because Forge serves the bundle from a path it chooses.
// - `build.outDir: 'build'` inside the bundle's folder: that is what manifest.yml's `resources[].path` points at.
// - Workers are classic scripts (`format: 'iife'`): the prover worker loads snarkjs with `importScripts`.
// - One alias keeps vendor code these frames never run out of the first download (perf-bundles; sizes and reasons are
//   in docs/plans/agent-notes/perf-bundles.md): Atlaskit's feature-gate client is replaced by a stand-in that gives the
//   answers an uninitialised client gives. test/ui/feature-gates-stub.test.ts fails when the Atlaskit code starts to
//   ask it something else.
// - No dev server settings: the bundles are only ever built, then run inside the Forge frame.
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { UserConfig } from 'vite';

export function bundleConfig(name: 'portal' | 'panel' | 'veil'): UserConfig {
  return defineConfig({
    root: `static/${name}`,
    base: './',
    plugins: [react()],
    worker: { format: 'iife' },
    resolve: {
      alias: [
        {
          find: /^@atlaskit\/feature-gate-js-client(\/feature-gates)?$/,
          replacement: fileURLToPath(new URL('./shared/feature-gates-stub.ts', import.meta.url)),
        },
      ],
    },
    build: {
      outDir: 'build',
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: false,
      rolldownOptions: {
        // packages/core is pure (P-8: no clock, randomness, storage or network; test/contracts/core.purity.test.ts), so a
        // module of it that nothing reads can be dropped. Without this, top-level `new Set([...])` tables (the English
        // drafter's word lists) pin the drafter, the cheaper-form search, the twin generator and the evaluator into
        // every first download through the package's barrel file, whether a screen shows them or not. `packages/crypto`
        // says the same in its package.json; core's package.json is not touched because the Forge backend bundles it too.
        treeshake: { moduleSideEffects: [{ test: /packages[\\/]core[\\/]src[\\/]/, sideEffects: false }] },
      },
    },
  });
}
