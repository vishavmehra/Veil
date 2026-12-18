/// <reference types="vite/client" />
// The single-file open verifier (scripts/pack-verifier.mjs, roadmap §2.2 item 10): the same page with its scripts and style
// written into it, so an auditor can save one file from the Veil page and open it from disk. Because an inline script is not
// 'self', the content policy names each block by its SHA-256. These tests check that the hashes are of exactly the text in the
// page, that every other rule of the folder version's policy is still there, and that the page names no file and nothing to load.
import { sha256Hex, unhex } from '@veil/crypto';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { packedPolicy, packVerifier } from '../../scripts/pack-verifier.mjs';

const built = (async () => {
  const out = await build({ configFile: 'verifier/vite.config.mjs', logLevel: 'silent', build: { write: false } });
  const files: Record<string, string> = {};
  for (const o of (Array.isArray(out) ? out : [out]).flatMap((r) => ('output' in r ? r.output : []))) {
    files[o.fileName] = o.type === 'chunk' ? o.code : typeof o.source === 'string' ? o.source : new TextDecoder().decode(o.source);
  }
  return files;
})();

const b64 = (text: string): string => btoa(String.fromCharCode(...unhex(sha256Hex(text))));
const policyOf = (html: string): Map<string, string[]> => {
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
  return new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0] !== '').map(([name, ...values]) => [name as string, values]));
};
const blocks = (html: string, tag: 'script' | 'style'): string[] => [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1] as string);

describe('the packed page', () => {
  it('holds the two scripts and the style as inline blocks, byte for byte, and nothing else of the folder version is lost', async () => {
    const files = await built;
    const page = packVerifier(files);
    expect(blocks(page, 'script')).toEqual([files['snarkjs.min.js'], files['verifier.js']]);
    expect(blocks(page, 'style')).toEqual([files['verifier.css']]);
    expect(page).toContain('<div id="app"></div>');
    expect(page.length).toBeGreaterThan(1_000_000); // the real bundle and snarkjs, not stubs
  });

  it('names each inline block by its SHA-256 and keeps every other rule of the folder version', async () => {
    const files = await built;
    const page = packVerifier(files);
    const was = policyOf(files['index.html'] ?? '');
    const now = policyOf(page);
    expect(now.get('script-src')).toEqual([...blocks(page, 'script').map((s) => `'sha256-${b64(s)}'`), "'wasm-unsafe-eval'"]);
    expect(now.get('style-src')).toEqual(blocks(page, 'style').map((s) => `'sha256-${b64(s)}'`));
    for (const [name, values] of was) if (name !== 'script-src' && name !== 'style-src') expect(now.get(name), name).toEqual(values);
    expect([...now.keys()]).toEqual([...was.keys()]);
    for (const d of ['default-src', 'connect-src', 'worker-src', 'frame-src', 'img-src', 'object-src', 'base-uri', 'form-action']) expect(now.get(d), d).toEqual(["'none'"]);
    const csp = [...now.entries()].map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
    expect(csp).not.toMatch(/'self'|unsafe-inline|'unsafe-eval'|https?:|\*|data:|blob:/);
  });

  it('names no file and loads nothing: no src or href, no form, frame, image, plugin or preload, no module script', async () => {
    const page = packVerifier(await built);
    const skeleton = page.replace(/<script>[\s\S]*?<\/script>/g, '<script></script>').replace(/<style>[\s\S]*?<\/style>/g, '<style></style>');
    expect(skeleton).not.toMatch(/\b(?:src|href)=/);
    expect(skeleton).not.toMatch(/<link\b|type="module"|<script\s/);
    const loading = new RegExp(['form', 'iframe', 'img', 'object', 'embed', 'video', 'audio'].map((tag) => `<${tag}\\b`).join('|'));
    expect(skeleton).not.toMatch(loading);
    expect(skeleton.length).toBeLessThan(2500); // the page itself is small; everything else is the two scripts and the style
  });

  it('is the same bytes on every run (the hashes cannot drift from the text)', async () => {
    const files = await built;
    expect(packVerifier(files)).toBe(packVerifier({ ...files }));
  });
});

describe('packVerifier on small inputs', () => {
  const page = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'none'" /><link rel="stylesheet" href="verifier.css" /></head><body><div id="app"></div><script src="snarkjs.min.js"></script><script src="verifier.js"></script></body></html>`;
  const files = (over: Record<string, string> = {}): Record<string, string> => ({ 'index.html': page, 'verifier.css': 'body{margin:0}', 'snarkjs.min.js': 'var a=1;', 'verifier.js': 'var b=2;', ...over });

  it('writes the policy for the blocks it wrote', () => {
    const out = packVerifier(files());
    expect(policyOf(out).get('script-src')).toEqual([`'sha256-${b64('var a=1;')}'`, `'sha256-${b64('var b=2;')}'`, "'wasm-unsafe-eval'"]);
    expect(policyOf(out).get('style-src')).toEqual([`'sha256-${b64('body{margin:0}')}'`]);
    expect(policyOf(out).get('connect-src')).toEqual(["'none'"]);
  });

  it('hashes the text the browser will run: line ends are normalised before the hash is taken and before the text is written', () => {
    const out = packVerifier(files({ 'verifier.js': 'var b=2;\r\nvar c=3;\r' }));
    expect(blocks(out, 'script')[1]).toBe('var b=2;\nvar c=3;\n');
    expect(policyOf(out).get('script-src')).toContain(`'sha256-${b64('var b=2;\nvar c=3;\n')}'`);
  });

  it('writes a closing script tag inside a script so that it cannot end the block, and refuses a comment opener', () => {
    const out = packVerifier(files({ 'verifier.js': 'var s="</script><b>";' }));
    expect(blocks(out, 'script')[1]).toBe('var s="<\\/script><b>";');
    expect(policyOf(out).get('script-src')).toContain(`'sha256-${b64('var s="<\\/script><b>";')}'`);
    expect(() => packVerifier(files({ 'verifier.js': 'var s="<!--";' }))).toThrow(/<!--/);
    expect(() => packVerifier(files({ 'verifier.css': 'a{}</style><b>' }))).toThrow(/style/);
  });

  it('refuses a page it does not know how to pack, or a policy with nothing to replace', () => {
    expect(() => packVerifier(files({ 'index.html': page.replace('<script src="verifier.js"></script>', '') }))).toThrow(/not the page/);
    expect(() => packVerifier(files({ 'index.html': page.replace('src="verifier.js"', 'src="other.js"') }))).toThrow(/not built/);
    expect(() => packVerifier({ 'index.html': page })).toThrow(/missing/);
    expect(() => packedPolicy("default-src 'none'", ['a'], 'b')).toThrow(/no script-src/);
  });
});
