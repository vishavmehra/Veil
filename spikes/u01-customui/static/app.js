'use strict';
// Veil U-01 spike: does a Forge Custom UI frame allow WebAssembly, Web Workers, File API?
// Plain JS, no bundler. Results go to the page, the console ("[U01] ...") and window.__u01.

// (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
const WASM_BYTES = new Uint8Array([
  0x00,0x61,0x73,0x6d,0x01,0x00,0x00,0x00,0x01,0x07,0x01,0x60,0x02,0x7f,0x7f,0x01,0x7f,
  0x03,0x02,0x01,0x00,0x07,0x07,0x01,0x03,0x61,0x64,0x64,0x00,0x00,
  0x0a,0x09,0x01,0x07,0x00,0x20,0x00,0x20,0x01,0x6a,0x0b,
]);

// Blob-worker source. Keep identical in behaviour to worker.js.
const WORKER_SRC = `
self.onmessage = async (e) => {
  const { kind, bytes } = e.data;
  try {
    if (kind === 'ping') { self.postMessage({ ok: true, detail: 'pong' }); return; }
    const { instance } = await WebAssembly.instantiate(bytes);
    self.postMessage({ ok: true, detail: 'add(2,3)=' + instance.exports.add(2, 3) });
  } catch (err) {
    self.postMessage({ ok: false, detail: err.name + ': ' + err.message });
  }
};`;

const results = {};
const violations = [];
const state = { autoDone: false, results, violations, dragEvents: { dragenter: 0, dragover: 0, drop: 0 } };
window.__u01 = state;

const rowsEl = document.getElementById('rows');

function report(id, status, detail) {
  results[id] = { status, detail: detail || '' };
  console.log('[U01] ' + id + ': ' + status + (detail ? ' - ' + detail : ''));
  let tr = document.getElementById('row-' + id);
  if (!tr) {
    tr = document.createElement('tr');
    tr.id = 'row-' + id;
    for (const cls of ['name', 'status', 'detail']) {
      const td = document.createElement('td');
      td.className = cls;
      tr.appendChild(td);
    }
    rowsEl.appendChild(tr);
  }
  tr.className = status.toLowerCase().replace('waiting', 'wait');
  tr.children[0].textContent = id;
  tr.children[1].textContent = status;
  tr.children[2].textContent = detail || '';
}

async function check(id, fn) {
  try { report(id, 'PASS', await fn()); }
  catch (e) { report(id, 'FAIL', (e && e.name ? e.name + ': ' : '') + (e && e.message ? e.message : String(e))); }
}

function callWorker(worker, msg, ms = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout ' + ms + 'ms (worker never answered)')), ms);
    worker.onmessage = (e) => { clearTimeout(t); e.data.ok ? resolve(e.data.detail) : reject(new Error(e.data.detail)); };
    worker.onerror = (e) => { clearTimeout(t); reject(new Error('worker error event: ' + (e.message || 'blocked or failed to load'))); };
    worker.postMessage(msg);
  });
}

// CSP violations (most useful output on the real Forge frame).
document.addEventListener('securitypolicyviolation', (e) => {
  const line = e.effectiveDirective + ' blocked ' + (e.blockedURI || '(eval/wasm)') + (e.sample ? ' sample=' + e.sample : '');
  violations.push(line);
  console.log('[U01][csp] ' + line);
  document.getElementById('violations').textContent = violations.join('\n');
});

// Do not navigate away if a file is dropped outside the drop zone.
for (const t of ['dragover', 'drop']) window.addEventListener(t, (e) => e.preventDefault());

function envInfo() {
  const info = {
    origin: location.origin,
    href: location.href,
    isSecureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated,
    framed: window.top !== window,
    sharedArrayBuffer: typeof SharedArrayBuffer,
    webAssembly: typeof WebAssembly,
    worker: typeof Worker,
    userAgent: navigator.userAgent,
  };
  document.getElementById('env').textContent = JSON.stringify(info, null, 2);
  console.log('[U01] env ' + JSON.stringify(info));
  results.env = { status: 'INFO', detail: JSON.stringify(info) };
}

async function runAuto() {
  envInfo();

  await check('js-eval-info', async () => {
    // Informational: is JS eval allowed (unsafe-eval)? FAIL here is expected under a strict CSP.
    const v = new Function('return 7')();
    if (v !== 7) throw new Error('unexpected ' + v);
    return 'new Function() works (unsafe-eval active)';
  });

  await check('wasm-main-thread', async () => {
    const { instance } = await WebAssembly.instantiate(WASM_BYTES);
    const r = instance.exports.add(2, 3);
    if (r !== 5) throw new Error('add(2,3)=' + r);
    return 'add(2,3)=5';
  });

  await check('wasm-instantiateStreaming', async () => {
    const resp = await fetch('add.wasm');
    const ct = resp.headers.get('content-type');
    const { instance } = await WebAssembly.instantiateStreaming(resp);
    const r = instance.exports.add(2, 3);
    if (r !== 5) throw new Error('add(2,3)=' + r);
    return 'add(2,3)=5, content-type=' + ct;
  });

  await check('wasm-fetch-bytes', async () => {
    // Fallback path if instantiateStreaming fails on MIME type: fetch + arrayBuffer + instantiate.
    const buf = await (await fetch('add.wasm')).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(buf);
    const r = instance.exports.add(2, 3);
    if (r !== 5) throw new Error('add(2,3)=' + r);
    return 'add(2,3)=5 via arrayBuffer';
  });

  // Worker from a same-origin script file.
  await check('worker-file-ping', async () => {
    const w = new Worker('worker.js');
    try { return await callWorker(w, { kind: 'ping' }); } finally { w.terminate(); }
  });
  await check('worker-file-wasm', async () => {
    const w = new Worker('worker.js');
    try { return await callWorker(w, { kind: 'wasm', bytes: WASM_BYTES }); } finally { w.terminate(); }
  });

  // Worker from a blob: URL.
  await check('worker-blob-ping', async () => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    try { return await callWorker(w, { kind: 'ping' }); } finally { w.terminate(); URL.revokeObjectURL(url); }
  });
  await check('worker-blob-wasm', async () => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    try { return await callWorker(w, { kind: 'wasm', bytes: WASM_BYTES }); } finally { w.terminate(); URL.revokeObjectURL(url); }
  });

  // Manual checks start as WAITING.
  report('file-input', 'WAITING', 'choose a file with the picker');
  report('drag-drop', 'WAITING', 'drop a file on the zone');

  state.autoDone = true;
  console.log('[U01] auto checks done');
}

// File content is never printed: only name, size, line count (mirrors the Veil rule that content stays local).
async function describe(file) {
  const text = await file.text();
  return file.name + ', ' + file.size + ' B, ' + text.split('\n').length + ' lines (read via File.text())';
}

document.getElementById('file-input').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  check('file-input', () => describe(f));
});

const zone = document.getElementById('drop-zone');
for (const t of ['dragenter', 'dragover']) {
  zone.addEventListener(t, (e) => {
    e.preventDefault();
    state.dragEvents[t]++;
    zone.classList.add('over');
  });
}
zone.addEventListener('dragleave', () => zone.classList.remove('over'));
zone.addEventListener('drop', (e) => {
  e.preventDefault();
  state.dragEvents.drop++;
  zone.classList.remove('over');
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!f) { report('drag-drop', 'FAIL', 'drop fired but dataTransfer.files is empty'); return; }
  check('drag-drop', () => describe(f));
});

runAuto();
