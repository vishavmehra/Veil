importScripts('/node_modules/snarkjs/build/snarkjs.min.js');

onmessage = async (e) => {
  try {
    const t = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(e.data.input, e.data.wasm, e.data.zkey, undefined, undefined, {
      singleThread: e.data.singleThread,
    });
    postMessage({ proof, publicSignals, innerMs: performance.now() - t });
  } catch (err) {
    postMessage({ error: String((err && err.stack) || err) });
  }
};
