// Tiny static server that SIMULATES a Forge Custom UI frame locally. Simulated CSP; the real Forge frame must still be checked after deploy.
//  - parent page   : http://localhost:PORT/host/<variant>      (no CSP; hosts the iframe)
//  - app (iframe)  : http://127.0.0.1:PORT/app/<variant>/...   (CSP header per variant; different host = cross-origin like the Forge CDN)
//  - iframe sandbox: exactly the tokens in the Forge docs "Sandbox restrictions" table
//    https://developer.atlassian.com/platform/forge/custom-ui/iframe/
// Forge publishes NO literal default CSP string, so several variants are tried (see RESULTS.md).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STATIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../static');
export const SANDBOX = 'allow-downloads allow-forms allow-modals allow-pointer-lock allow-same-origin allow-scripts';

// declarable = can this be produced with values the Forge CLI validator accepts in permissions.content.scripts?
export const VARIANTS = {
  'control-no-csp':        { csp: null, declarable: 'n/a (control)' },
  'A-strict-self':         { csp: "default-src 'self'; script-src 'self'", declarable: 'yes (no permissions needed)' },
  'B-wasm-unsafe-eval':    { csp: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'", declarable: 'NO (CLI rejects wasm-unsafe-eval)' },
  'C-unsafe-eval':         { csp: "default-src 'self'; script-src 'self' 'unsafe-eval'", declarable: 'yes (content.scripts: unsafe-eval)' },
  'D-unsafe-eval+blob':    { csp: "default-src 'self'; script-src 'self' 'unsafe-eval' blob:", declarable: 'yes (content.scripts: unsafe-eval, blob:)' },
  'E-wasm-unsafe-eval+blob': { csp: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:", declarable: 'NO (CLI rejects wasm-unsafe-eval)' },
  'F-forge-observed-2025': { csp: "default-src 'self'; script-src 'self' https://forge.cdn.prod.atlassian-dev.net 'unsafe-inline'", declarable: 'approximation of header quoted in a 2025 community thread (other directives assumed)' },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm' };

export function startServer(port = 0) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const portNow = server.address().port;
      try {
        if (parts[0] === 'host' && VARIANTS[parts[1]]) {
          const src = `http://127.0.0.1:${portNow}/app/${encodeURIComponent(parts[1])}/index.html`;
          res.writeHead(200, { 'content-type': MIME['.html'] });
          res.end(`<!doctype html><title>host</title><iframe id="app" sandbox="${SANDBOX}" src="${src}" width="900" height="900"></iframe>`);
          return;
        }
        if (parts[0] === 'app' && VARIANTS[parts[1]]) {
          const rel = parts.slice(2).join('/') || 'index.html';
          const file = path.resolve(STATIC_DIR, rel);
          if (!file.startsWith(STATIC_DIR + path.sep)) { res.writeHead(403); res.end(); return; }
          const body = await readFile(file);
          const headers = { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' };
          const csp = VARIANTS[parts[1]].csp;
          if (csp) headers['content-security-policy'] = csp;
          res.writeHead(200, headers);
          res.end(body);
          return;
        }
        res.writeHead(404); res.end('not found');
      } catch { res.writeHead(404); res.end('not found'); }
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('serve.mjs')) {
  const s = await startServer(Number(process.env.PORT) || 8787);
  console.log('listening on', s.address().port, '; open http://localhost:' + s.address().port + '/host/C-unsafe-eval');
}
