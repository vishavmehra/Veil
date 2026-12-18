// scripts/check-bundles.mjs (perf-bundles): the rules that decide what counts as "before first paint" and when a
// bundle is over budget. These run on small made-up build folders, so `npm run check` needs no build. The real
// bundles are checked by `npm run check:bundles` after `npm run build:ui`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { breaches, BUDGETS, firstPaintFiles, htmlFiles, measureBundle, staticImports } from '../../scripts/check-bundles.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'veil-bundles-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function makeBuild(name: string, files: Record<string, string>): string {
  const dir = join(scratch, name);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

const HTML = `<!doctype html><html><head>
<script type="module" crossorigin src="./assets/index-A.js"></script>
<link rel="modulepreload" crossorigin href="./assets/chunk-B.js">
<link rel="stylesheet" crossorigin href="./assets/index-A.css">
<link rel="icon" href="https://example.com/favicon.ico">
</head><body></body></html>`;

describe('staticImports', () => {
  it('finds static import and re-export forms and ignores import()', () => {
    const code =
      'import{a as b}from"./chunk-1.js";import "./side.js";export*from"./re.js";import x from "./dflt.js";' +
      'const lazy=()=>import("./lazy.js");const url=import.meta.url;import{c}from"lodash";';
    expect(staticImports(code)).toEqual(['./chunk-1.js', './side.js', './re.js', './dflt.js']);
  });
});

describe('htmlFiles', () => {
  it('lists the page-local scripts and links and skips external addresses', () => {
    expect(htmlFiles(HTML)).toEqual(['assets/index-A.js', 'assets/chunk-B.js', 'assets/index-A.css']);
  });
});

describe('firstPaintFiles', () => {
  it('follows static imports from the page and leaves out lazy chunks and workers', () => {
    const dir = makeBuild('first-paint', {
      'index.html': HTML,
      'assets/index-A.js': 'import{x}from"./chunk-B.js";const tab=()=>import("./Tab-C.js");new Worker(new URL("./w-D.js",import.meta.url));',
      'assets/chunk-B.js': 'import"./chunk-E.js";export const x=1;',
      'assets/chunk-E.js': 'export const e=1;',
      'assets/index-A.css': 'a{}',
      'assets/Tab-C.js': 'export const y=1;',
      'assets/w-D.js': 'self.onmessage=()=>{}',
    });
    expect(firstPaintFiles(dir)).toEqual(['assets/chunk-B.js', 'assets/chunk-E.js', 'assets/index-A.css', 'assets/index-A.js']);
  });
});

describe('measureBundle and breaches', () => {
  let n = 0;
  const small = (extra: Record<string, string> = {}): string =>
    makeBuild(`m-${++n}`, {
      'index.html': HTML,
      'assets/index-A.js': 'export const a=1;',
      'assets/chunk-B.js': 'export const b=1;',
      'assets/index-A.css': 'a{}',
      ...extra,
    });

  it('counts the page files toward first paint and the rest only toward the folder', () => {
    const m = measureBundle(small({ 'assets/Tab-C.js': 'x'.repeat(5000) }));
    expect(m.files.find((f) => f.file === 'assets/Tab-C.js')?.firstPaint).toBe(false);
    expect(m.files.find((f) => f.file === 'assets/index-A.js')?.firstPaint).toBe(true);
    expect(m.firstPaintRaw).toBeLessThan(m.totalRaw);
  });

  it('passes a small bundle', () => {
    for (const name of Object.keys(BUDGETS)) expect(breaches(name, measureBundle(small()))).toEqual([]);
  });

  it('fails a first load, or one chunk, over budget', () => {
    const m = measureBundle(small());
    for (const [name, budget] of Object.entries(BUDGETS)) {
      expect(breaches(name, { ...m, firstPaintGzip: budget.firstPaintGzip })).toEqual([]);
      expect(breaches(name, { ...m, firstPaintGzip: budget.firstPaintGzip + 1 })).toHaveLength(1);
    }
    const lazy = { ...m, files: [...m.files, { file: 'assets/big.js', raw: 1, gzip: (BUDGETS['veil']?.anyChunkGzip ?? 0) + 1, firstPaint: false }] };
    expect(breaches('veil', lazy)).toHaveLength(1);
  });

  it('fails when the panel or portal carries a proving file', () => {
    const m = measureBundle(small({ 'prover/schedule.zkey.0': 'k', 'assets/snarkjs.min-X.js': 's' }));
    expect(breaches('panel', m)).toHaveLength(2);
    expect(breaches('portal', m)).toHaveLength(2);
    expect(breaches('veil', m)).toEqual([]);
  });

  it('refuses a bundle with no budget', () => {
    expect(breaches('nope', measureBundle(small()))).toHaveLength(1);
  });
});
