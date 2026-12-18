// Final audio pass on a rendered film: measures loudness, applies a two-pass EBU R128 loudnorm to -14 LUFS (YouTube's
// playback reference) with true peak under -1 dBTP, and copies the video stream untouched.
//   node scripts/master.mjs out/film.mp4 out/veil-master.mp4
import { spawnSync } from "node:child_process";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: node scripts/master.mjs <in.mp4> <out.mp4>");
  process.exit(2);
}
const target = "I=-14:TP=-1.0:LRA=11";
const pass1 = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", input, "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"], { encoding: "utf8" });
const json = pass1.stderr.slice(pass1.stderr.lastIndexOf("{"), pass1.stderr.lastIndexOf("}") + 1);
const m = JSON.parse(json);
console.log(`measured ${m.input_i} LUFS, true peak ${m.input_tp} dBTP, LRA ${m.input_lra}`);
const af = `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
const pass2 = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", input, "-c:v", "copy", "-af", af, "-ar", "48000", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", output], { stdio: "inherit" });
process.exit(pass2.status ?? 1);
