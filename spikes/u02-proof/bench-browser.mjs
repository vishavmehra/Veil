// Browser proving benchmark: static server + installed Google Chrome (headless) via playwright-core.
// Usage: node bench-browser.mjs [sizes...]   (default: 16 32 64; run build.mjs first)
// Each run uses a fresh browser context, so every proof is a cold page, as for a real user.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const RUNS = 3;
const MODES = ['worker', 'main', 'worker-1t'];
const sizes = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [16, 32, 64];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const resultsFile = path.join(ROOT, 'results/browser.json');
const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : {};
results.chrome = browser.version();

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

for (const n of sizes) {
  const runs = [];
  for (let r = 0; r < RUNS; r++) {
    for (const mode of MODES) {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.on('pageerror', (e) => console.error('pageerror', e.message));
      await page.goto(`${origin}/web/bench.html`);
      const res = await page.evaluate(([size, m]) => window.bench(size, m), [n, mode]);
      if (!res.ok) throw new Error(`browser proof did not verify: ${JSON.stringify(res)}`);
      console.log(JSON.stringify(res));
      runs.push(res);
      await context.close();
    }
  }
  const summary = {};
  for (const mode of MODES) {
    const p = runs.filter((x) => x.mode === mode).map((x) => x.proveMs);
    summary[mode] = { medianMs: median(p), minMs: Math.min(...p), maxMs: Math.max(...p), runsMs: p };
  }
  results[n] = { summary, runs };
  fs.mkdirSync(path.dirname(resultsFile), { recursive: true });
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
  console.log(n, JSON.stringify(summary));
}

await browser.close();
server.close();
