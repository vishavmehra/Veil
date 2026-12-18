// Build of the open verifier (roadmap §2.2 item 10): `npm run build:verifier` writes `verifier/dist/`, a folder of four files
// that opens from disk or from any static host and makes no network request.
//   index.html, verifier.css   this folder's own files, copied as they are
//   snarkjs.min.js             snarkjs's prebuilt browser script, the same file the prover worker loads (static/shared/prover.ts)
//   verifier.js                main.ts with @veil/core, @veil/crypto and the pinned verification key bundled in
// One classic script (an IIFE), not a module: a page opened from disk refuses module scripts. A plain .mjs because it needs
// Node's file reading and the workspace has no Node type definitions.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const here = import.meta.dirname;
const COPIED = {
  'index.html': resolve(here, 'index.html'),
  'verifier.css': resolve(here, 'verifier.css'),
  'snarkjs.min.js': resolve(here, '../node_modules/snarkjs/build/snarkjs.min.js'),
};

export default defineConfig({
  root: here,
  base: './',
  publicDir: false,
  plugins: [
    {
      name: 'veil-verifier-copy',
      generateBundle() {
        for (const [fileName, from] of Object.entries(COPIED)) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync(from) });
        }
      },
    },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    lib: { entry: resolve(here, 'main.ts'), formats: ['iife'], name: 'VeilVerifier', fileName: () => 'verifier.js' },
  },
});
