// Hand-driven take: one window on one site records while the operator does each shot by hand; Enter marks each slot's start
// and end. Used for Plan B (the guided demo on veil-dev; plan/shots.json "fallbackB" says what to click per shot) and for
// S08 in Rovo, whose chat layout is not scripted (U-09 has never been seen working). Ends on about:blank like every take.
//   node capture/take-manual.mjs --state <file> --site dev|partner --slots S02,S03,S04 [--path /jira/apps]
// Plan B:  --site dev --slots S02,S03,S04,S05,S06,S07,S09,S10,S11,S14,S16,S15  (cut.mjs takes split shots from this one window;
//          crop the left and right columns with "crop" in plan/edits.json)
// Rovo:    --site partner --slots S08
// Teamwork Graph: --site dev --slots S19 --path /jira (then open search by hand)
import readline from "node:readline/promises";
import { mark, runTake } from "./lib.mjs";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const site = opt("site") ?? "dev";
const slots = (opt("slots") ?? "").split(",").filter(Boolean);
if (!["dev", "partner"].includes(site) || !slots.length) throw new Error("usage: --site dev|partner --slots S02,S03,...");

await runTake(`manual-${site}`, [site], async (take, T) => {
  const host = site === "dev" ? T.devSite : T.partnerSite;
  await take.page[site].goto(`https://${host}${opt("path") ?? "/jira"}`, { waitUntil: "domcontentloaded" });
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (const s of slots) {
      await rl.question(`Get ready for ${s} (plan/shots.json), then press Enter to start it. `);
      mark(take, s, "start");
      await rl.question(`Do ${s} now; press Enter when it ends. `);
      mark(take, s, "end");
    }
  } finally {
    rl.close();
  }
});
