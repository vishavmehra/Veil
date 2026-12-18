// manifest.yml and src/index.ts must agree, and the manifest must say what the design says about scopes and egress.
// Text checks only: `src/index.ts` imports @forge/resolver, which is not loaded in unit tests, and no YAML parser is
// an approved dependency. The full schema check is `spikes/_forge-cli/validate-manifest.cjs` (owner runs `forge lint`).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = readFileSync('manifest.yml', 'utf8');
const entry = readFileSync('src/index.ts', 'utf8');

describe('manifest.yml', () => {
  it('every handler it names is exported by src/index.ts', () => {
    const handlers = [...manifest.matchAll(/handler:\s*index\.(\w+)/g)].map((m) => m[1] as string);
    expect(handlers.length).toBeGreaterThanOrEqual(6);
    for (const h of handlers) expect(entry, h).toMatch(new RegExp(`export const ${h}\\b`));
  });

  it('every function key referenced by a module is declared, and every declared function is used', () => {
    const declared = new Set([...manifest.matchAll(/^\s*-\s*key:\s*([\w-]+-fn)\s*$/gm)].map((m) => m[1]));
    const used = new Set([...manifest.matchAll(/function:[ \t]*([\w-]+-fn)/g)].map((m) => m[1]));
    expect([...used].filter((f) => !declared.has(f))).toEqual([]);
    expect([...declared].filter((f) => !used.has(f))).toEqual([]);
  });

  it('asks only for the scopes the design allows, and for storage', () => {
    const scopes = [
      ...manifest.matchAll(/^\s*-\s*(read:[\w:-]+|write:[\w:-]+|delete:[\w:-]+|storage:[\w:-]+)\s*(#.*)?$/gm),
    ].map((m) => m[1]);
    // The three `object` scopes are the Teamwork Graph connector's (P1 item 5); `read:page:confluence` is the Agent Gate's
    // Confluence seam (P2). Both owner-approved 2026-12-18.
    expect(scopes.sort()).toEqual([
      'delete:object:jira',
      'read:jira-work',
      'read:object:jira',
      'read:page:confluence',
      'storage:app',
      'write:jira-work',
      'write:object:jira',
    ]);
  });

  it('the Teamwork Graph connector has no form, no outside host, and copies no permissions (P1 item 5)', () => {
    const block = manifest.slice(manifest.indexOf('graph:connector:'), manifest.indexOf('\n  function:'));
    expect(block).toMatch(/objectTypes:\s*\n\s*-\s*atlassian:document\s*\n/);
    expect(block).toMatch(/replicatesPermissions:\s*false/);
    expect(block).toMatch(/onConnectionChange:\s*\n\s*function:\s*graph-connection-fn/);
    expect(block).not.toMatch(/formConfiguration|validateConnection|auth:/);
  });

  it('every scope line carries a comment saying why', () => {
    const lines = manifest.split('\n');
    lines.forEach((line, i) => {
      if (/^\s*-\s*(read|write|delete|storage):/.test(line))
        expect(lines[i - 1] ?? '', line).toMatch(/^\s*#\s*\S/);
    });
  });

  it('declares exactly the egress the app needs, and the browser sandbox allowances (D-42, D-44)', () => {
    for (const host of [
      '*.webtrigger.atlassian.app',
      'api.anthropic.com',
      'api.tokenfactory.nebius.com',
      'api.meta.ai',
    ]) {
      expect(manifest).toContain(host);
    }
    expect(manifest).toContain('unsafe-eval');
    expect(manifest).toMatch(/['"]blob:['"]/);
    expect(manifest).not.toMatch(/external:[\s\S]*client:/);
  });

  it('the inbound web trigger is the dynamic v2 format under the key the code looks up', () => {
    expect(manifest).toMatch(/key:\s*veil-inbound/);
    expect(manifest).toMatch(/urlFormat:\s*v2/);
    expect(manifest).toMatch(/response:\s*\n?\s*type:\s*dynamic/);
  });

  it('no provider key or secret value is written in the manifest', () => {
    expect(manifest).not.toMatch(/\bsk-[A-Za-z0-9]/);
    expect(manifest).not.toMatch(/API_KEY\s*[:=]\s*\S/);
  });
});
