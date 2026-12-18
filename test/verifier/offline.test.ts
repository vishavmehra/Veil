/// <reference types="vite/client" />
// The open verifier never makes a network request (roadmap §2.2 item 10; design-doc §22 rule 4: the page says so, so it must be
// true). Three nets, each able to catch what the others miss:
//   1. the code: none of the verifier's own source or its built script names a way to reach a network;
//   2. the page: its content policy forbids connections, workers, frames and images, and it loads only its own files;
//   3. the run: every check, on good and on changed files, calls no network API.
// snarkjs.min.js is third-party and does name `fetch` (it can read a key from a URL); the page never gives it a URL, and net 2
// is what would stop it if it tried.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'vite';
import dateText from '../../verifier/examples/verified-date.json?raw';
import earlierText from '../../verifier/examples/earlier-history-fingerprint.json?raw';
import transcriptText from '../../verifier/examples/transcript.json?raw';
import { checkTranscriptText, makeVerifier } from '../../verifier/check';
import { browserSnarkjs } from './browser-snarkjs';

/** Ways a page reaches out, or runs code it fetched. A hit in the verifier's own code is a failure. */
const NETWORK = [
  /\bfetch\s*\(/,
  /XMLHttpRequest/,
  /\bWebSocket\b/,
  /\bEventSource\b/,
  /sendBeacon/,
  /importScripts/,
  /\bnew\s+(?:Shared)?Worker\b/,
  /serviceWorker/,
  /\bimport\s*\(/,
  /\bhttps?:\/\/[A-Za-z0-9]/, // a URL; the text "https://" in a sentence is not one
  /\blocation\s*(?:\.|=)/,
  /document\.write/,
];

const SOURCES = import.meta.glob('../../verifier/*.{ts,html,css,mjs}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('net 1: the code', () => {
  it('names no way to reach a network, in any file of the verifier', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(6);
    for (const [path, text] of Object.entries(SOURCES)) {
      const code = path.endsWith('.ts') || path.endsWith('.mjs') ? text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '') : text.replace(/<!--[\s\S]*?-->/g, '');
      for (const pattern of NETWORK) expect(code, `${path} matches ${String(pattern)}`).not.toMatch(pattern);
    }
  });

  it('flags each pattern on a sample, so the patterns themselves are tested', () => {
    const samples = ['fetch("/x")', 'new XMLHttpRequest()', 'new WebSocket(u)', 'new EventSource(u)', 'navigator.sendBeacon(u)', 'importScripts(u)', 'new Worker(u)', 'navigator.serviceWorker.register(u)', 'import("./x")', 'a="https://example.com"', 'location.href = u', 'document.write(x)'];
    for (const s of samples) expect(NETWORK.some((p) => p.test(s)), s).toBe(true);
    expect(NETWORK.some((p) => p.test('without https://, a port'))).toBe(false);
  });
});

describe('net 2: the built page', () => {
  // Built in memory with the real config, so this checks what `npm run build:verifier` writes.
  const built = (async () => {
    const out = await build({ configFile: 'verifier/vite.config.mjs', logLevel: 'silent', build: { write: false } });
    const files = new Map<string, string>();
    for (const o of (Array.isArray(out) ? out : [out]).flatMap((r) => ('output' in r ? r.output : []))) {
      files.set(o.fileName, o.type === 'chunk' ? o.code : typeof o.source === 'string' ? o.source : new TextDecoder().decode(o.source));
    }
    return files;
  })();

  it('is four files and nothing else: the page, its style, snarkjs and the verifier script', async () => {
    expect([...(await built).keys()].sort()).toEqual(['index.html', 'snarkjs.min.js', 'verifier.css', 'verifier.js']);
  });

  it('has a verifier script that names no way to reach a network', async () => {
    const script = (await built).get('verifier.js') ?? '';
    expect(script.length).toBeGreaterThan(100_000); // the real bundle, not an empty chunk
    for (const pattern of NETWORK) expect(script, String(pattern)).not.toMatch(pattern);
  });

  it('forbids connections, workers, frames, images and plugins, and allows only its own scripts and styles', async () => {
    const html = (await built).get('index.html') ?? '';
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    const directives = new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0] !== '').map(([name, ...values]) => [name as string, values]));
    expect(directives.get('default-src')).toEqual(["'none'"]);
    for (const d of ['connect-src', 'worker-src', 'frame-src', 'img-src', 'object-src', 'base-uri', 'form-action']) expect(directives.get(d), d).toEqual(["'none'"]);
    expect(directives.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]); // WebAssembly may compile; nothing may eval text
    expect(directives.get('style-src')).toEqual(["'self'"]);
    expect(csp).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:|\*|data:|blob:/);
  });

  it('loads only files from its own folder, as classic scripts, with no inline script', async () => {
    const files = await built;
    const html = files.get('index.html') ?? '';
    const refs = [...html.matchAll(/\b(?:src|href)="([^"]*)"/g)].map((m) => m[1] as string);
    expect(refs.sort()).toEqual(['snarkjs.min.js', 'verifier.css', 'verifier.js']);
    for (const ref of refs) expect(files.has(ref), ref).toBe(true);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/); // every script has a src
    expect(html).not.toMatch(/type="module"/); // a module script is refused when the page is opened from disk
    // Elements that load something or submit something (built from names, so this file holds no literal tag for them).
    const loading = new RegExp(['form', 'iframe', 'img', 'object', 'embed', 'video', 'audio'].map((tag) => `<${tag}\\b`).join('|'));
    expect(html).not.toMatch(loading);
    expect(html).not.toMatch(/<link[^>]+(?:preload|prefetch|modulepreload)/);
  });
});

describe('net 3: the run', () => {
  const calls: string[] = [];
  const trap = (name: string) => (): never => {
    calls.push(name);
    throw new Error(`network: ${name}`);
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
  });

  it('calls no network API while checking good files, changed files and files that are not files', async () => {
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker']) vi.stubGlobal(name, trap(name));
    vi.stubGlobal('navigator', { sendBeacon: trap('sendBeacon') });
    expect(() => globalThis.fetch('https://example.invalid/')).toThrow(); // the trap works, so an empty list below means something
    expect(calls).toEqual(['fetch']);
    calls.length = 0;
    const verifier = makeVerifier(browserSnarkjs);
    const changed = dateText.replace('"boundDays": 5', '"boundDays": 3');
    for (const text of [dateText, changed, transcriptText, 'not json', '{}']) {
      await verifier.checkDateFile(text, earlierText);
      checkTranscriptText(text);
    }
    expect(calls).toEqual([]);
  });
});
