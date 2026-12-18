// Pack the open verifier into ONE html file (roadmap §2.2 item 10; the owner removed the hosted copy, D-46, so an auditor
// gets the file from the Veil page and opens it from disk). Run by `npm run build:verifier` after the Vite build.
//
//   Input:  verifier/dist/{index.html, verifier.css, snarkjs.min.js, verifier.js}
//   Output: verifier/dist/veil-verifier.html, and a copy in static/{veil,portal}/public/verifier/ (git-ignored; Vite copies
//           `public/` into the bundle, which the manifest ships, so the app serves it from its own origin: no external host)
//
// The page is the same page with its two scripts and its style written into it. An inline script is no longer "'self'", so
// the content policy names each inline block by its SHA-256 instead: the browser runs exactly these bytes and nothing else,
// and every other rule of the policy (no connection, worker, frame, image, plugin, form) is the one the folder version has.
// test/verifier/pack.test.ts checks the hashes, the rules and that no file is referenced.
import console from 'node:console';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
export const PACKED_NAME = 'veil-verifier.html';
const COPIES = ['static/veil/public/verifier', 'static/portal/public/verifier'];

const sha256Base64 = (text) => createHash('sha256').update(text, 'utf8').digest('base64');
/** What the HTML parser hands the script engine: line ends are normalised, so the hash is taken over the same text. */
const normalise = (text) => text.replace(/\r\n?/g, '\n');

/** Script text that can sit inside <script>…</script> and mean the same: `</script` is the one thing that would end it early. */
function inlineScript(name, text) {
  const body = normalise(text);
  if (body.includes('<!--')) throw new Error(`${name} contains "<!--", which changes how a script element is parsed`);
  return body.replace(/<\/(script)/gi, '<\\/$1');
}
function inlineStyle(name, text) {
  const body = normalise(text);
  if (/<\/style|<!--/i.test(body)) throw new Error(`${name} contains markup that would end a style element`);
  return body;
}

/** The content policy of the folder version with `'self'` replaced by the hashes of the inline blocks. */
export function packedPolicy(policy, scriptHashes, styleHash) {
  const out = policy
    .replace(/script-src[^;]*/, `script-src ${scriptHashes.map((h) => `'sha256-${h}'`).join(' ')} 'wasm-unsafe-eval'`)
    .replace(/style-src[^;]*/, `style-src 'sha256-${styleHash}'`);
  if (out === policy || /'self'/.test(out)) throw new Error('index.html has no script-src / style-src to replace');
  return out;
}

/** `files` maps the four built file names to their text; returns the text of the single page. */
export function packVerifier(files) {
  for (const n of ['index.html', 'verifier.css', 'snarkjs.min.js', 'verifier.js']) if (typeof files[n] !== 'string') throw new Error(`missing ${n}`);
  let html = files['index.html'];
  const scriptHashes = [];
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (_all, src) => {
    const text = files[src];
    if (typeof text !== 'string') throw new Error(`index.html names ${src}, which is not built`);
    const body = inlineScript(src, text);
    scriptHashes.push(sha256Base64(body));
    return `<script>${body}</script>`;
  });
  const styleBody = inlineStyle('verifier.css', files['verifier.css']);
  html = html.replace(/<link rel="stylesheet" href="verifier\.css"\s*\/?>/, () => `<style>${styleBody}</style>`);
  if (scriptHashes.length !== 2 || !html.includes('<style>')) throw new Error('index.html is not the page this script packs');
  html = html.replace(/(http-equiv="Content-Security-Policy"\s+content=")([^"]+)(")/, (_all, a, policy, c) => `${a}${packedPolicy(policy, scriptHashes, sha256Base64(styleBody))}${c}`);
  if (/<(?:script|link)\b[^>]*\b(?:src|href)=/.test(html)) throw new Error('the packed page still names a file');
  return html;
}

export function main() {
  const dist = path.join(root, 'verifier', 'dist');
  const read = (n) => {
    const p = path.join(dist, n);
    if (!fs.existsSync(p)) throw new Error(`missing ${p}; run npm run build:verifier first`);
    return fs.readFileSync(p, 'utf8');
  };
  const page = packVerifier({ 'index.html': read('index.html'), 'verifier.css': read('verifier.css'), 'snarkjs.min.js': read('snarkjs.min.js'), 'verifier.js': read('verifier.js') });
  fs.writeFileSync(path.join(dist, PACKED_NAME), page);
  for (const dir of COPIES) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, PACKED_NAME), page);
  }
  console.log(`packed ${PACKED_NAME}: ${page.length} characters, copied to ${COPIES.join(', ')}`);
  return 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
