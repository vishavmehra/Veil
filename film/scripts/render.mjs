// Renders the film through the Remotion renderer (it launches its own headless Chrome; no Atlassian page is opened).
//   node scripts/render.mjs stills <outDir> <frame,frame,...> [scale]   -> JPEG stills + sheet.jpg (4 across)
//   node scripts/render.mjs video <out.mp4> [from-to]                    -> H.264 + AAC
// Adapted from possessed-film/scripts/render.mjs (without its shared browser lock: nothing else drives this renderer).
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [mode, out, arg, scaleArg] = process.argv.slice(2);
if (!mode || !out) {
  console.error("usage: node scripts/render.mjs stills <dir> <frames> [scale] | video <out.mp4> [from-to]");
  process.exit(2);
}
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts"), publicDir: path.resolve("public") });
const composition = await selectComposition({ serveUrl, id: "Film" });
if (mode === "stills") {
  fs.mkdirSync(out, { recursive: true });
  const scale = Number(scaleArg ?? 0.5);
  const files = [];
  for (const frame of arg.split(",").map(Number)) {
    const output = path.join(out, `f${String(frame).padStart(5, "0")}.jpg`);
    await renderStill({ serveUrl, composition, frame, output, imageFormat: "jpeg", jpegQuality: 88, scale });
    files.push(output);
  }
  const cols = Math.min(4, files.length), w = Math.round(1920 * scale), h = Math.round(1080 * scale);
  spawnSync("ffmpeg", ["-v", "error", "-y", ...files.flatMap((f) => ["-i", f]), "-filter_complex",
    files.map((_, i) => `[${i}]scale=${w}:${h}[v${i}]`).join(";") + ";" + files.map((_, i) => `[v${i}]`).join("") + `xstack=inputs=${files.length}:layout=` +
    files.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|") + ":fill=black", path.join(out, "sheet.jpg")]);
  console.log(path.join(out, "sheet.jpg"));
} else {
  const [a, b] = (arg ?? "").split("-").map(Number);
  const frameRange = Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  let last = -1;
  await renderMedia({
    serveUrl, composition, codec: "h264", outputLocation: out, crf: 18, pixelFormat: "yuv420p", audioCodec: "aac", audioBitrate: "256k",
    concurrency: 4, frameRange, jpegQuality: 92, imageFormat: "jpeg", offthreadVideoCacheSizeInBytes: 1024 ** 3,
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; console.log(`render ${(progress * 100).toFixed(0)}%`); } },
  });
  console.log("wrote", out);
}
