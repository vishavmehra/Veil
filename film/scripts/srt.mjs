// Writes the caption file for YouTube from plan/PLAN.json (the same cues that are burned in).   node scripts/srt.mjs [out.srt]
import fs from "node:fs";

const out = process.argv[2] ?? "out/veil.en.srt";
const plan = JSON.parse(fs.readFileSync("plan/PLAN.json", "utf8"));
const fps = plan.meta.fps;
const ts = (f) => {
  const ms = Math.round((f / fps) * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const cues = plan.lines.flatMap((l) => l.cues);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync(out, cues.map((c, i) => `${i + 1}\n${ts(c.from)} --> ${ts(c.to)}\n${c.text}\n`).join("\n"), "utf8");
console.log(`${out}: ${cues.length} cues`);
