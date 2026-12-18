// static/shared/feature-gates-stub.ts replaces @atlaskit/feature-gate-js-client in the bundles (static/vite.base.ts).
// That is only safe while the Atlaskit code the UI uses asks the client for nothing the stand-in does not answer. This
// reads the installed Atlaskit packages reachable from the ones the UI imports (@atlaskit/button, @atlaskit/lozenge)
// and fails if one of them calls another method of the client or imports it in a form the build does not swap.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import FeatureGates from '../../static/shared/feature-gates-stub';

const ROOTS = ['@atlaskit/button', '@atlaskit/lozenge'];
const SWAPPED = new Set(['@atlaskit/feature-gate-js-client', '@atlaskit/feature-gate-js-client/feature-gates']);
const OWN_CLIENT = new Set(['@atlaskit/feature-gate-js-client', '@atlaskit/flag-client']);

const readJson = (path: string): { dependencies?: Record<string, string> } =>
  JSON.parse(readFileSync(path, 'utf8')) as { dependencies?: Record<string, string> };

/** Every @atlaskit package reachable through `dependencies` from the packages the UI imports, as install folders. */
function reachableAtlaskit(): Map<string, string> {
  const found = new Map<string, string>();
  const queue = [...ROOTS];
  while (queue.length > 0) {
    const name = queue.pop() ?? '';
    const dir = join('node_modules', name);
    if (found.has(name) || !existsSync(join(dir, 'package.json'))) continue;
    found.set(name, dir);
    for (const dep of Object.keys(readJson(join(dir, 'package.json')).dependencies ?? {})) if (dep.startsWith('@atlaskit/')) queue.push(dep);
  }
  return found;
}

function jsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return jsFiles(path);
    return path.endsWith('.js') ? [path] : [];
  });
}

describe('the feature-gate stand-in', () => {
  it('answers like an uninitialised client', () => {
    expect(FeatureGates.checkGate()).toBe(false);
    expect(FeatureGates.getExperimentValue('experiment', 'isEnabled', 'default')).toBe('default');
    expect(FeatureGates.getExperimentValue('experiment', 'count', 3)).toBe(3);
    expect(FeatureGates.initializeCompleted()).toBe(false);
  });

  it('covers every method the reachable Atlaskit code calls, in the import forms the build swaps', () => {
    const packages = reachableAtlaskit();
    expect([...packages.keys()]).toEqual(expect.arrayContaining(['@atlaskit/button', '@atlaskit/platform-feature-flags']));
    const calls = new Set<string>();
    const importers: string[] = [];
    const strange: string[] = [];
    for (const [name, dir] of packages) {
      if (OWN_CLIENT.has(name)) continue;
      for (const file of jsFiles(join(dir, 'dist', 'esm'))) {
        const code = readFileSync(file, 'utf8');
        if (!code.includes('feature-gate-js-client')) continue;
        importers.push(name);
        for (const m of code.matchAll(/\bimport\b([^;'"]*?)\bfrom\s*['"](@atlaskit\/feature-gate-js-client[^'"]*)['"]/g)) {
          const [, bindings = '', specifier = ''] = m;
          if (!SWAPPED.has(specifier) || bindings.includes('{')) strange.push(`${name}: ${m[0]}`);
        }
        for (const m of code.matchAll(/\bFeatureGates\.(\w+)/g)) calls.add(m[1] ?? '');
      }
    }
    expect(importers.length).toBeGreaterThan(0); // the scan still finds the importers it was written for
    expect(strange).toEqual([]);
    const missing = [...calls].filter((method) => !(method in FeatureGates));
    expect(missing).toEqual([]);
  });
});
