// Same-origin worker file. Keep identical in behaviour to WORKER_SRC in app.js (the blob variant).
self.onmessage = async (e) => {
  const { kind, bytes } = e.data;
  try {
    if (kind === 'ping') { self.postMessage({ ok: true, detail: 'pong' }); return; }
    const { instance } = await WebAssembly.instantiate(bytes);
    self.postMessage({ ok: true, detail: 'add(2,3)=' + instance.exports.add(2, 3) });
  } catch (err) {
    self.postMessage({ ok: false, detail: err.name + ': ' + err.message });
  }
};
