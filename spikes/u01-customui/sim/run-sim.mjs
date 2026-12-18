// Drives the simulated Forge frame with the installed Google Chrome (headless) via playwright-core.
// SIMULATED CSP; the real Forge frame must still be checked after deploy.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { startServer, VARIANTS } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../_forge-cli/package.json'));
const { chromium } = require('playwright-core');

const CHECKS = ['js-eval-info', 'wasm-main-thread', 'wasm-instantiateStreaming', 'wasm-fetch-bytes',
  'worker-file-ping', 'worker-file-wasm', 'worker-blob-ping', 'worker-blob-wasm', 'file-input', 'drag-drop'];

const server = await startServer(0);
const port = server.address().port;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const version = browser.version();
const all = {};

for (const [name, v] of Object.entries(VARIANTS)) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const consoleLines = [];
  page.on('console', (m) => { if (m.text().startsWith('[U01]')) consoleLines.push(m.text()); });
  await page.goto(`http://localhost:${port}/host/${encodeURIComponent(name)}`);
  const frame = await (async () => {
    for (let i = 0; i < 50; i++) { const f = page.frames().find((x) => x.url().includes('/app/')); if (f) return f; await page.waitForTimeout(100); }
    throw new Error('no app frame');
  })();
  await frame.waitForFunction(() => window.__u01 && window.__u01.autoDone, null, { timeout: 40000 });

  // File input: Playwright setInputFiles (real file chooser path without OS dialog).
  await frame.locator('#file-input').setInputFiles(path.join(here, 'sample.log'));
  await frame.waitForFunction(() => window.__u01.results['file-input'] && window.__u01.results['file-input'].status !== 'WAITING', null, { timeout: 5000 });

  // Drag-and-drop: SYNTHETIC DataTransfer + dispatched events (untrusted events; not a real OS drag).
  await frame.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['synthetic line 1\nsynthetic line 2\n'], 'dropped.log', { type: 'text/plain' }));
    const zone = document.getElementById('drop-zone');
    for (const t of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await frame.waitForFunction(() => window.__u01.results['drag-drop'].status !== 'WAITING', null, { timeout: 5000 });

  const snap = await frame.evaluate(() => ({ results: window.__u01.results, violations: window.__u01.violations, origin: location.origin }));
  all[name] = { csp: v.csp, declarable: v.declarable, origin: snap.origin, results: snap.results, violations: snap.violations };
  await ctx.close();
}
await browser.close();
server.close();

const out = { simulated: true, note: 'Simulated CSP; the real Forge frame must still be checked after deploy.', chrome: version, date: new Date().toISOString(), variants: all };
writeFileSync(path.join(here, 'results.json'), JSON.stringify(out, null, 2));

// Markdown table
const short = (s) => (s === 'PASS' ? 'PASS' : s === 'FAIL' ? 'FAIL' : s);
const names = Object.keys(all);
console.log('Chrome', version, '(simulated CSP)\n');
console.log('| check | ' + names.join(' | ') + ' |');
console.log('| --- | ' + names.map(() => '---').join(' | ') + ' |');
for (const c of CHECKS) console.log('| ' + c + ' | ' + names.map((n) => short(all[n].results[c]?.status ?? '?')).join(' | ') + ' |');
console.log('\nDetails of FAIL results:');
for (const n of names) for (const c of CHECKS) { const r = all[n].results[c]; if (r && r.status === 'FAIL') console.log(`- ${n} / ${c}: ${r.detail}`); }
console.log('\nCSP violations per variant:');
for (const n of names) console.log(`- ${n}: ${all[n].violations.length ? '\n    ' + all[n].violations.join('\n    ') : 'none'}`);
