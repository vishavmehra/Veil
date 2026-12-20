// Cuts the live slots out of the recorded takes: public/captures/<slot>.mp4 (H.264, 1920x1080, 30 fps) plus <slot>.json
// (seconds, source take, and for S02 the network tally). Split shots take the same interval from both windows, so they
// stay on one clock. plan/edits.json may list `cuts` (source seconds to drop) or `clipCuts` (seconds from the clip's start) per shot id (S07 cuts both S07L and S07R);
// `in`, `rate` and `crop` are keyed by slot id (S04L) and applied later by Remotion.     node capture/cut.mjs [take ...]   (default: every take found)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { FILM } from "./lib.mjs";

// slot id -> [mark slot, page]
const MAP = {
  S02: ["S02", "dev"], S03: ["S03", "partner"], S04L: ["S04", "dev"], S04R: ["S04", "partner"], S05: ["S05", "partner"],
  S06: ["S06", "partner"], S07L: ["S07", "dev"], S07R: ["S07", "partner"], S09: ["S09", "dev"],
  S10: ["S10", "partner"], S11: ["S11", "dev"], S11G: ["S11G", "dev"], S13L: ["S13", "partner"], S13R: ["S13", "dev"], S14: ["S14", "dev"],
  S14D: ["S14D", "dev"], S15: ["S15", "dev"], S16: ["S16", "dev"],
  S18K: ["S18K", "agent"], S18: ["S18", "dev"], S19A: ["S19A", "dev"], S19C: ["S19C", "dev"],
};
// S18K and S18 come from take M (capture/take-mcp.mjs): the consent page in the agent window, then Harbor's portal answering.
// S19A and S19C come from take G (capture/take-graph.mjs): the admin page with the connection, and the date's Jira comment.
const PAD = 0.4;
const root = path.join(FILM, "out", "captures");
const outDir = path.join(FILM, "public", "captures");
const edits = fs.existsSync(path.join(FILM, "plan", "edits.json")) ? JSON.parse(fs.readFileSync(path.join(FILM, "plan", "edits.json"), "utf8")) : {};
fs.mkdirSync(outDir, { recursive: true });

const takes = process.argv.slice(2).length ? process.argv.slice(2) : fs.existsSync(root) ? fs.readdirSync(root) : [];
for (const take of takes) {
  const marksFile = path.join(root, take, "marks.json");
  if (!fs.existsSync(marksFile)) continue;
  const { marks, net } = JSON.parse(fs.readFileSync(marksFile, "utf8"));
  for (const [slot, [m, page]] of Object.entries(MAP)) {
    const a = marks.find((x) => x.slot === m && x.edge === "start");
    const b = marks.findLast((x) => x.slot === m && x.edge === "end");
    if (!a || !b) continue;
    // A one-window take (take-manual.mjs, Plan B) records every slot on the one page it has.
    const pg = a.at[page] !== undefined ? page : Object.keys(a.at)[0];
    const src = path.join(root, take, `${pg}.webm`);
    if (!fs.existsSync(src)) continue;
    // `from` / `to` (keyed by slot id, seconds of the webm) override the marks when the mark clock and the recording drift
    // apart (take 3 on 2026-12-20: the limits page stayed up after S16's end mark, and S15's end mark is past the recording).
    const t0 = edits[slot]?.from ?? Math.max(0, a.at[pg] - PAD), t1 = edits[slot]?.to ?? b.at[pg] + PAD;
    // `cuts` are source seconds of one webm; `clipCuts` are seconds from the clip's start, so a split shot drops the same
    // instant from both windows (their recordings start a fraction of a second apart).
    const drop = [...(edits[m]?.cuts ?? []), ...(edits[m]?.clipCuts ?? []).map(([x, y]) => [t0 + x, t0 + y])].sort((p, q) => p[0] - q[0]);
    const keep = [];
    let cur = t0;
    for (const [x, y] of drop) { if (x > cur) keep.push([cur, Math.min(x, t1)]); cur = Math.max(cur, y); }
    if (cur < t1) keep.push([cur, t1]);
    const filter = keep.map(([x, y], i) => `[0:v]trim=start=${x.toFixed(3)}:end=${y.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`).join(";") +
      `;${keep.map((_, i) => `[v${i}]`).join("")}concat=n=${keep.length}:v=1:a=0,fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[v]`;
    const out = path.join(outDir, `${slot}.mp4`);
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", src, "-filter_complex", filter, "-map", "[v]", "-c:v", "libx264", "-crf", "16", "-preset", "slow", out], { stdio: "inherit" });
    if (r.status !== 0) { console.error(`${slot}: ffmpeg failed`); process.exitCode = 1; continue; }
    const seconds = keep.reduce((s, [x, y]) => s + (y - x), 0);
    const meta = { slot, take, page: pg, seconds: Number(seconds.toFixed(2)), from: Number(t0.toFixed(2)), cuts: drop };
    if (slot === "S02" && net?.S02) meta.net = { requests: net.S02.requests, maxBody: net.S02.maxBody, fileBytes: net.S02.fileBytes };
    fs.writeFileSync(path.join(outDir, `${slot}.json`), JSON.stringify(meta, null, 1));
    console.log(`${slot.padEnd(5)} ${seconds.toFixed(1)} s from ${take}/${pg}.webm`);
  }
}
console.log("Next: python audio/plan.py (set plan/live.json flags first), then node scripts/storyboard.mjs and a stills check.");
