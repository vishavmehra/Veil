// What the issue panel downloads before it can draw is what static/panel/main.tsx reaches through static imports; an
// `import()` starts a later download (perf-budget-2, B-48). `npm run check:bundles` measures the built files, but it is not
// part of `npm run check` and needs a build; this reads the sources, so a static import that drags a lazy part's code back
// into the first download fails here before anything is built. Only the repository's own relative imports are followed:
// a vendor package or an @veil package is not walked, and a type-only import is not an import in the built file.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Paths are relative to the repository root, which is where the tests run (as in the other source checks).
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm;

const slash = (p: string): string => p.replace(/\\/g, '/');

function resolveFile(from: string, spec: string): string | undefined {
  const base = slash(join(dirname(from), spec));
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => /\.[a-z]+$/.test(p) && existsSync(p));
}

/** Every repository file reachable from `entry` through static relative imports. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      const next = resolveFile(file, m[1] ?? '');
      if (next !== undefined) queue.push(next);
    }
  }
  return seen;
}

describe('the issue panel, first download', () => {
  const first = reachable('static/panel/main.tsx');

  it('reaches the screen and the checks it draws with', () => {
    for (const file of ['static/panel/PanelApp.tsx', 'static/shared/derive.ts', 'static/shared/schema-for.ts', 'static/shared/asker-view.ts', 'static/shared/ui.tsx'])
      expect(first, file).toContain(file);
  });

  it('does not reach the lazy parts or what only they read', () => {
    const lazy = [
      'static/panel/ComposeAids.tsx',
      'static/panel/TwinBox.tsx',
      'static/panel/DemoTools.tsx',
      'static/panel/DiagnosisBlock.tsx',
      'static/panel/ReadBackLine.tsx',
      // what they read: the file engine (evaluator, parsers), the twin, the demo, the conclusion's words and its pack, the read-back words
      'static/shared/engine.kernel.ts',
      'static/shared/twin.ts',
      'static/shared/demo.ts',
      'static/shared/diagnosis-view.ts',
      'static/shared/readback.ts',
      'packs/demo.pack.json',
    ];
    for (const file of lazy) expect(first, file).not.toContain(file);
  });
});

describe('the portal panel, first download', () => {
  const first = reachable('static/portal/main.tsx');

  it('reaches the screen and the checks it draws with', () => {
    for (const file of ['static/portal/PortalApp.tsx', 'static/shared/PolicyForm.tsx', 'static/shared/derive.ts', 'static/shared/engine.ts'])
      expect(first, file).toContain(file);
  });

  it('does not reach the transcript card or what only it reads', () => {
    for (const file of ['static/shared/TranscriptPanel.tsx', 'static/shared/transcript.ts']) expect(first, file).not.toContain(file);
  });
});
