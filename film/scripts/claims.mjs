// Honesty check for the film (invariant I-7). Fails when narration (script.json and the rendered audio/vo-lines.json),
// timeline text (captions, labels, chips, cards), the shot list or any motion-graphic source uses a banned claim, or when a
// line names a feature whose live slot is conditional without that condition. "Rovo", in any case, is banned outright:
// it is not available on our sites, so the film neither names it nor says it is missing (owner, 2026-12-19).
//   node scripts/claims.mjs
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const BANNED = [/zero[- ]leakage/i, /tamper[- ]?proof/i, /proves? delivery/i, /\bguaranteed\b/i, /\b(never|can ?not|can't|can never|could never|will never|won't)\s+(be\s+)?leak(s|ed)?\b/i, /\btrustless\b/i,
  /rovo/i, /marketplace/i, /free ?tsa/i, /\b(claude|anthropic|nebius|llama)\b/i, /\bagent gate\b/i, /\bsynthetic twin\b/i, /\bwhat-if\b/i, /\bblockchain\b/i, /100\s?% safe/i, /\bunhackable\b/i, /\bbullet-?proof\b/i, /\bfully secure\b/i, /\bproduction[- ]ready\b/i];
// A word that may be said only when a live slot proves it (plan/live.json flag), or in a fallback line that is spoken only
// when that slot was NOT captured ("unless": flag) and says plainly that it is not shown: in the line itself, or on the
// fallback shot the line is spoken over (a card's `note` or a live shot's chips, on screen for the whole shot).
const NOT_SHOWN = /\bnot shown\b/i;
const NEEDS = [
  { re: /\bMCP\b/, flag: "S18" },
  { re: /\bTeamwork Graph\b/i, flag: "S19" },
  { re: /\bConfluence\b/, flag: "S17" },
  { re: /\btwo (live|real) Atlassian sites\b|\bbetween the two sites\b/i, flag: "TWO_SITES" },
  { re: /\bslips?\b|\btwenty-one\b/i, flag: "S13" },
  { re: /\btranscript\b|\bauditor\b/i, flag: "S15" },
];
const problems = [];
const check = (where, text) => {
  for (const b of BANNED) if (b.test(text)) problems.push(`${where}: banned wording ${b} in "${text.slice(0, 90)}"`);
};

// Since BOUND_CIRCUIT = 'staffed', a verified date no longer assumes tasks run in parallel (copy.ts tx.bound.staffed).
const circuit = /export const BOUND_CIRCUIT\b[^=]*=\s*'(\w+)'/.exec(fs.readFileSync("../packages/core/src/config.ts", "utf8"))?.[1];
if (circuit === "staffed") BANNED.push(/\b(run|runs|running) in parallel\b|\bparallel line\b/i);

const script = JSON.parse(fs.readFileSync("plan/script.json", "utf8"));
// What the shot itself puts on screen for its whole length: a fallback card's note, or a live shot's chips.
const cardNote = Object.fromEntries(JSON.parse(fs.readFileSync("plan/timeline.json", "utf8")).shots.map((s) => [s.id, [s.card?.note ?? "", ...(s.chips ?? []).map((c) => (typeof c === "string" ? c : c.text))].join(" · ")]));
for (const l of script.lines) {
  check(`script ${l.id}`, l.text);
  const saysNotShown = NOT_SHOWN.test(l.text) || NOT_SHOWN.test(cardNote[l.shot] ?? "");
  for (const n of NEEDS) {
    if (!n.re.test(l.text) || l.if === n.flag || ([].concat(l.unless ?? []).includes(n.flag) && saysNotShown)) continue;
    problems.push(`script ${l.id}: says ${n.re} but is neither conditional on ${n.flag} ("if") nor a fallback ("unless") that says it is not shown`);
  }
}
// The spoken steps must be the ones facts.json holds (read from the captures): N20 says the first, N22 both.
const LADDER_WORD = { 3: "three", 5: "five", 7: "seven", 10: "ten", 14: "fourteen", 21: "twenty-one", 28: "twenty-eight", 42: "forty-two", 56: "fifty-six" };
const FACTS = JSON.parse(fs.readFileSync("plan/facts.json", "utf8")).values;
for (const [id, n] of [["N20", FACTS.boundBefore], ["N22", FACTS.boundBefore], ["N22", FACTS.boundAfter]]) {
  const l = script.lines.find((x) => x.id === id);
  if (l && !new RegExp(`\\b${LADDER_WORD[n]}\\b`, "i").test(l.text)) problems.push(`script ${id}: does not say "${LADDER_WORD[n]}" (facts.json step ${n})`);
}
const walk = (v, where) => {
  if (typeof v === "string") check(where, v);
  else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${where}.${k}`);
};
walk(JSON.parse(fs.readFileSync("plan/timeline.json", "utf8")), "timeline");
walk(JSON.parse(fs.readFileSync("plan/shots.json", "utf8")), "shots");
// The narration as rendered: a line removed from script.json can linger in vo-lines.json.
walk(JSON.parse(fs.readFileSync("audio/vo-lines.json", "utf8")).lines.map((l) => ({ id: l.id, text: l.text })), "vo-lines");
const src = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(path.join(dir, e.name)) : /\.(tsx?|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []));
for (const file of src("src")) {
  const text = fs.readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
  for (const m of text.matchAll(/(["'`])((?:(?!\1).){4,})\1|>([^<>{}\n]{4,})</g)) check(file, m[2] ?? m[3]);
}
// UI text the shot list quotes as "text [copy.id]" must still be copy.ts's wording. Either the quote holds the whole string
// (its {placeholders} filled in, e.g. "Sent: within 10 working days."), or the quote, with {x} and "…" read as any text, is
// part of it. A line that quotes in 'single quotes' is checked on the quoted part.
const { COPY, VERIFIER_COPY } = await import(pathToFileURL(path.resolve("../static/shared/copy.ts")).href);
const ALL = { ...COPY, ...VERIFIER_COPY };
const norm = (x) => x.replace(/\s+/g, " ").trim();
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wild = (x, gap) => new RegExp(norm(x).split(/\{\w+\}|…/).map(esc).join(gap));
let quoted = 0;
const quotes = (v, where) => {
  if (typeof v === "string") {
    const m = /^(.*\S)\s+\[((?:tx|gs|graph)\.[\w.-]+)\]$/.exec(v);
    if (!m) return;
    quoted++;
    const want = ALL[m[2]];
    if (want === undefined) return void problems.push(`${where}: copy.ts has no ${m[2]}`);
    const parts = [...m[1].matchAll(/'([^']{3,})'/g)].map((q) => q[1]);
    const ok = (parts.length ? parts : [m[1]]).some((q) => wild(want, ".+?").test(norm(q)) || wild(q, "[\\s\\S]*").test(norm(want)));
    if (!ok) problems.push(`${where}: "${m[1].slice(0, 70)}" is not copy.ts ${m[2]} ("${want.slice(0, 70)}")`);
  } else if (Array.isArray(v)) v.forEach((x, i) => quotes(x, `${where}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) quotes(x, `${where}.${k}`);
};
quotes(JSON.parse(fs.readFileSync("plan/shots.json", "utf8")), "shots");

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`claims: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`claims: ok (${script.lines.length} lines, timeline, shots, ${quoted} quoted UI strings against copy.ts, ${src("src").length} source files; bound circuit ${circuit})`);
