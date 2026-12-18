// Measures what a built Custom UI bundle does on first load, in headless Chrome, with a stub in place of the Forge bridge.
//
//   node scripts/measure-first-paint.mjs [panel|portal|veil ...] [--runs 5] [--slow] [--tabs]
//
// Run `npm run build:ui` first. The bundle is served from a local server that gzips like a CDN and sits under a nested
// path (the way Forge serves a resource: the page's own address is not the site root). The stub is `window.__bridge`,
// which @forge/bridge needs before any code runs; every resolver call is refused, so the screens paint their error
// states and nothing needs a backend. Reported per run: first-contentful-paint, when the page's <h1> appears, the
// requests made and bytes sent by then (gzip, as served). `--slow` throttles to 1.6 Mbit/s, 150 ms round trip and a 4x
// slower CPU (the Lighthouse mobile profile). `--tabs` (veil) opens every tab and reports the chunks each one loads and
// any script error. Uses only Node's built-ins and a Chrome or Edge found in the usual places; no new package.
import { spawn } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { URL } from 'node:url';
import zlib from 'node:zlib';

const { fetch, WebSocket } = globalThis; // Node 22 and later

const root = path.resolve(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const STUB = `
  window.__calls = [];
  window.__bridge = { callBridge: async (cmd, payload) => {
    window.__calls.push(cmd + (payload && payload.functionKey ? ':' + payload.functionKey : ''));
    if (cmd === 'getContext') return { extension: { issue: { key: 'DEMO-1' } }, siteUrl: 'https://example.atlassian.net', locale: 'en-US' };
    if (cmd === 'invoke') throw new Error('stub: no backend');
    return undefined;
  } };
  window.__m = { errors: [] };
  addEventListener('error', (e) => window.__m.errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => window.__m.errors.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  new PerformanceObserver((l) => { for (const p of l.getEntries()) if (p.name === 'first-contentful-paint') window.__m.fcp = p.startTime; }).observe({ type: 'paint', buffered: true });
  new MutationObserver(() => { if (window.__m.h1 === undefined && document.querySelector('h1')) window.__m.h1 = performance.now(); }).observe(document, { childList: true, subtree: true });
`;

export function serve(bundleRoots) {
  const cache = new Map();
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const m = /^\/forge\/(panel|portal|veil)\/(.*)$/.exec(url.pathname);
    const file = m === null ? undefined : path.join(bundleRoots[m[1]], decodeURIComponent(m[2] === '' ? 'index.html' : m[2]));
    if (file === undefined || !file.startsWith(bundleRoots[m[1]]) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    let body = cache.get(file);
    if (body === undefined) {
      body = zlib.gzipSync(fs.readFileSync(file), { level: 6 });
      cache.set(file, body);
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip', 'cache-control': 'no-store' });
    res.end(body);
  });
}

export async function launch() {
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (exe === undefined) throw new Error('no Chrome or Edge found; install one or edit BROWSERS in this script');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veil-fp-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && port === undefined; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      port = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    } catch {
      /* not yet */
    }
  }
  if (port === undefined) throw new Error('the browser did not start');
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id !== undefined) waiting.get(msg.id)?.(msg);
    else for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      waiting.set(n, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      ws.send(JSON.stringify({ id: n, method, params, sessionId }));
    });
  const close = () => {
    ws.close();
    child.kill();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      /* Windows keeps the profile folder locked for a moment after exit; it is in the temp folder */
    }
  };
  return { send, listeners, close };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openPage(cdp, slow) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const to = (method, params) => cdp.send(method, params, sessionId);
  const requests = new Map();
  const onEvent = (msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Network.requestWillBeSent') requests.set(msg.params.requestId, { url: msg.params.request.url, at: msg.params.timestamp, bytes: 0, done: false });
    if (msg.method === 'Network.loadingFinished') Object.assign(requests.get(msg.params.requestId) ?? {}, { bytes: msg.params.encodedDataLength, done: true });
    if (msg.method === 'Network.loadingFailed') Object.assign(requests.get(msg.params.requestId) ?? {}, { failed: msg.params.errorText, done: true });
  };
  cdp.listeners.add(onEvent);
  await to('Page.enable');
  await to('Network.enable');
  await to('Network.setCacheDisabled', { cacheDisabled: true });
  if (slow) {
    await to('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await to('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await to('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  const evaluate = async (expression) => (await to('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const close = async () => {
    cdp.listeners.delete(onEvent);
    await cdp.send('Target.closeTarget', { targetId });
  };
  return { to, requests, evaluate, close };
}

const short = (url) => url.replace(/^.*\/forge\/[a-z]+\//, '');
const sumBytes = (requests) => [...requests.values()].reduce((n, r) => n + r.bytes, 0);

async function measure(cdp, name, port, slow) {
  const page = await openPage(cdp, slow);
  await page.to('Page.navigate', { url: `http://127.0.0.1:${port}/forge/${name}/index.html` });
  for (let i = 0; i < 300; i++) {
    if ((await page.evaluate('window.__m && window.__m.h1')) !== undefined) break;
    await sleep(100);
  }
  for (let i = 0; i < 100 && (await page.evaluate('window.__m.fcp')) === undefined; i++) await sleep(100); // the paint follows the DOM
  const m = await page.evaluate('window.__m');
  await sleep(500); // let late first-load requests finish
  const result = {
    fcp: m.fcp, h1: m.h1, errors: m.errors,
    requests: [...page.requests.values()].map((r) => short(r.url)).filter((u) => !u.endsWith('favicon.ico')),
    bytes: sumBytes(page.requests), calls: await page.evaluate('window.__calls'),
  };
  return { page, result };
}

async function openEveryTab(cdp, name, port) {
  const { page } = await measure(cdp, name, port, false);
  const ids = await page.evaluate("[...document.querySelectorAll('[role=tab]')].map((t) => t.id)");
  const out = [];
  for (const id of ids) {
    const before = new Set([...page.requests.keys()]);
    await page.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      if (await page.evaluate("!document.querySelector('[role=tabpanel] .vl-loading')")) break;
    }
    await sleep(300);
    const text = await page.evaluate("document.querySelector('[role=tabpanel]').innerText.slice(0, 60)");
    const loaded = [...page.requests].filter(([k]) => !before.has(k)).map(([, r]) => `${short(r.url)} ${r.bytes}`);
    out.push({ id, text: text.replace(/\s+/g, ' '), loaded });
  }
  const errors = await page.evaluate('window.__m.errors');
  await page.close();
  return { out, errors };
}

export async function main(argv) {
  const names = argv.filter((a) => ['panel', 'portal', 'veil'].includes(a));
  if (names.length === 0) names.push('panel', 'portal', 'veil');
  const runs = Number(argv[argv.indexOf('--runs') + 1]) || 5;
  const slow = argv.includes('--slow');
  const bundleRoots = Object.fromEntries(['panel', 'portal', 'veil'].map((n) => [n, path.join(root, 'static', n, 'build')]));
  const server = serve(bundleRoots);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const cdp = await launch();
  try {
    for (const name of names) {
      const fcp = [];
      const h1 = [];
      let last;
      for (let i = 0; i < runs; i++) {
        const { page, result } = await measure(cdp, name, port, slow);
        fcp.push(result.fcp ?? NaN);
        h1.push(result.h1 ?? NaN);
        last = result;
        await page.close();
      }
      const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      console.log(`${name} (${slow ? 'slow: 1.6 Mbit/s, 150 ms, CPU x4' : 'local'}, ${runs} runs): FCP median ${median(fcp).toFixed(0)} ms, h1 median ${median(h1).toFixed(0)} ms; ${last.requests.length} requests, ${last.bytes} B sent gzip`);
      console.log(`  requests: ${last.requests.join(', ')}`);
      console.log(`  bridge calls on load: ${last.calls.join(', ')}`);
      if (last.errors.length > 0) console.log(`  page errors: ${last.errors.join(' | ')}`);
      if (argv.includes('--tabs') && name === 'veil') {
        const { out, errors } = await openEveryTab(cdp, name, port);
        for (const t of out) console.log(`  tab ${t.id}: "${t.text}" loaded ${t.loaded.length === 0 ? 'nothing new' : t.loaded.join(', ')}`);
        if (errors.length > 0) console.log(`  page errors after opening tabs: ${errors.join(' | ')}`);
      }
    }
  } finally {
    cdp.close();
    server.close();
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
