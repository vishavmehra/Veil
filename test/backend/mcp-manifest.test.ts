// The `rovo:mcp` entry in manifest.yml (task p1-rovo-mcp; awaiting the owner's approval, see the commit message). Text
// checks like manifest.test.ts: no YAML parser is an approved dependency. The schema check is the Forge CLI's own
// validator (`forge lint`, run by the owner); the key checks below are what the offline validator also enforces.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = readFileSync('manifest.yml', 'utf8');
const entry = readFileSync('src/index.ts', 'utf8');

/** The lines under a top-level module key such as `rovo:mcp:`, up to the next module key at the same indent. */
function section(key: string): string {
  const m = new RegExp(`^  ${key}:\\n([\\s\\S]*?)(?=^  [\\w:]+:\\s*$|^[a-z])`, 'm').exec(manifest);
  return m?.[1] ?? '';
}

const mcp = section('rovo:mcp');
const tools = [...mcp.matchAll(/^\s{8}-\s*([\w-]+)\s*$/gm)].map((m) => m[1] as string);
const actions = section('action');
const actionKeys = [...actions.matchAll(/^\s{4}-\s*key:\s*([\w-]+)\s*$/gm)].map((m) => m[1] as string);

describe('manifest.yml: the partner query tools (rovo:mcp)', () => {
  it('declares one module with a short name, and lists at least the four tools', () => {
    expect(manifest.match(/^ {2}rovo:mcp:/gm)).toHaveLength(1); // the platform allows one per app
    expect(/^\s{6}name:\s*(.+)$/m.exec(mcp)?.[1]?.length ?? 99).toBeLessThanOrEqual(30);
    expect(tools).toEqual(['veil-mcp-check-probe', 'veil-mcp-send-probe', 'veil-mcp-list-answers', 'veil-mcp-verified-dates']);
    expect(tools.length).toBeLessThanOrEqual(50);
  });

  it('every tool is a declared action, and an action is not exposed under two names', () => {
    for (const t of tools) expect(actionKeys, t).toContain(t);
    expect(new Set(tools).size).toBe(tools.length);
  });

  it('every tool action names a function whose handler src/index.ts exports', () => {
    for (const t of tools) {
      const block = new RegExp(`key:\\s*${t}\\n([\\s\\S]*?)(?=\\n {4}- key:|\\n\\S|$)`).exec(actions)?.[1] ?? '';
      const fn = /function:\s*([\w-]+)/.exec(block)?.[1] ?? '';
      expect(fn, t).not.toBe('');
      const handler = new RegExp(`- key: ${fn}\\n\\s+handler: index\\.(\\w+)`).exec(manifest)?.[1] ?? '';
      expect(entry, `${t} -> ${fn}`).toMatch(new RegExp(`export const ${handler}\\b`));
    }
  });

  it('only the send tool writes, and it says so: the rest are GET', () => {
    const verbOf = (t: string): string =>
      new RegExp(`key:\\s*${t}\\n[\\s\\S]*?actionVerb:\\s*(\\w+)`).exec(actions)?.[1] ?? '';
    expect(verbOf('veil-mcp-send-probe')).toBe('CREATE');
    for (const t of tools.filter((x) => x !== 'veil-mcp-send-probe')) expect(verbOf(t), t).toBe('GET');
  });

  it('does not hand an outside agent the Rovo agent\'s own two actions (scopes and egress are checked in manifest.test.ts)', () => {
    expect(tools).not.toContain('veil-next-probe');
    expect(tools).not.toContain('veil-ask-probe');
  });
});
