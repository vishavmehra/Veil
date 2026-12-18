// Size budget for the three Custom UI bundles, measured on the built files (run `npm run build:ui` first).
//
//   node scripts/check-bundles.mjs            check every bundle against its budget; exit 1 on a breach
//   node scripts/check-bundles.mjs --report   also print every file, raw and gzip, and what loads before first paint
//
// "Before first paint" is what static/<name>/build/index.html asks for up front: the entry script, its stylesheets and
// the chunks it imports statically (Vite lists those as modulepreload links). Chunks that are only reached through
// `import()` (tabs, the proving code) and worker files are not counted: they download when a user does something.
// Sizes are gzip level 9 of the file bytes, which is close to what a CDN sends. The numbers below come from the
// measurements in docs/plans/agent-notes/perf-bundles.md; each budget is about 8% above what the build produced, so an
// ordinary dependency patch passes and a real regression (a heavy module pulled into the first load) does not.
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');

/** Bytes of gzip per bundle for what loads before first paint. `veil` also has a cap on any one lazy chunk. */
export const BUDGETS = {
  panel: { firstPaintGzip: 148_000 },
  portal: { firstPaintGzip: 155_000 },
  veil: { firstPaintGzip: 154_000, anyChunkGzip: 150_000 },
};

/** The issue panel and the portal panel must never carry proving code or files (D-46: they live in `veil` only). */
export const NO_PROVER_IN = ['panel', 'portal'];
const PROVER_FILE = /(^|\/)(prover|snarkjs)|\.(zkey|wasm)(\.\d+)?$/i;

const gzipSize = (buf) => zlib.gzipSync(buf, { level: 9 }).length;

/** Every file under `dir`, as paths relative to it with forward slashes. */
export function listFiles(dir) {
  const out = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else out.push(next);
    }
  };
  walk('');
  return out.sort();
}

/** Files named by index.html (script src, stylesheet and modulepreload links), as paths relative to the build folder. */
export function htmlFiles(html) {
  const found = new Set();
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)) {
    const url = m[1];
    if (/^[a-z]+:|^\/\//i.test(url)) continue; // an external address is not a bundle file
    found.add(url.replace(/^\.\//, ''));
  }
  return [...found];
}

/** Static imports of a built chunk (`import x from "./a.js"`, `import "./a.js"`, `export * from "./a.js"`); `import()` is not one. */
export function staticImports(code) {
  const found = [];
  for (const m of code.matchAll(/(?:^|[;}\n])\s*(?:import|export)\s*(?:[^'"()]*?\bfrom\s*)?["']([^"']+)["']/g)) {
    if (m[1]?.startsWith('.')) found.push(m[1]);
  }
  return found;
}

/** Everything that loads before first paint: the html's own files plus, transitively, the chunks they import statically. */
export function firstPaintFiles(dir) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file) || !fs.existsSync(path.join(dir, file))) return;
    seen.add(file);
    if (!file.endsWith('.js')) return;
    const here = path.posix.dirname(file);
    for (const spec of staticImports(fs.readFileSync(path.join(dir, file), 'utf8'))) visit(path.posix.normalize(path.posix.join(here, spec)));
  };
  for (const f of htmlFiles(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'))) visit(f);
  return [...seen].sort();
}

/** Measure one built bundle folder. */
export function measureBundle(dir) {
  const first = new Set(firstPaintFiles(dir));
  const files = listFiles(dir).map((file) => {
    const buf = fs.readFileSync(path.join(dir, file));
    return { file, raw: buf.length, gzip: gzipSize(buf), firstPaint: first.has(file) || file === 'index.html' };
  });
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
  const early = files.filter((f) => f.firstPaint);
  return { files, firstPaintRaw: sum(early, 'raw'), firstPaintGzip: sum(early, 'gzip'), totalRaw: sum(files, 'raw') };
}

/** The budget rules, as a list of breaches (empty when the bundle is within budget). */
export function breaches(name, measured) {
  const out = [];
  const budget = BUDGETS[name];
  if (budget === undefined) return [`no budget is set for bundle "${name}"`];
  if (measured.firstPaintGzip > budget.firstPaintGzip)
    out.push(`${name}: ${measured.firstPaintGzip} B gzip before first paint, budget ${budget.firstPaintGzip} B`);
  if (budget.anyChunkGzip !== undefined) {
    for (const f of measured.files.filter((x) => x.file.endsWith('.js') && x.gzip > budget.anyChunkGzip))
      out.push(`${name}: ${f.file} is ${f.gzip} B gzip, one chunk may be at most ${budget.anyChunkGzip} B`);
  }
  if (NO_PROVER_IN.includes(name)) {
    for (const f of measured.files.filter((x) => PROVER_FILE.test(x.file))) out.push(`${name}: ${f.file} is proving code or a proving file; those ship in the veil resource only`);
  }
  return out;
}

const kb = (n) => `${(n / 1000).toFixed(1)} kB`.padStart(10);

export function main(argv) {
  const report = argv.includes('--report');
  let failed = false;
  for (const name of Object.keys(BUDGETS)) {
    const dir = path.join(root, 'static', name, 'build');
    if (!fs.existsSync(path.join(dir, 'index.html'))) {
      console.error(`${name}: no build at ${dir}; run npm run build:ui first`);
      failed = true;
      continue;
    }
    const m = measureBundle(dir);
    console.log(`${name}: before first paint ${kb(m.firstPaintRaw)} raw, ${kb(m.firstPaintGzip)} gzip (budget ${kb(BUDGETS[name].firstPaintGzip)}); whole folder ${kb(m.totalRaw)}`);
    if (report) {
      for (const f of m.files.filter((x) => x.raw >= 1000 || x.firstPaint))
        console.log(`  ${f.firstPaint ? '*' : ' '} ${kb(f.raw)} ${kb(f.gzip)}  ${f.file}`);
    }
    for (const b of breaches(name, m)) {
      console.error(`BREACH ${b}`);
      failed = true;
    }
  }
  if (report) console.log('  (* = loads before first paint; columns are raw and gzip)');
  return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
