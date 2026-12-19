// Writes plan/storyboard.md from plan/PLAN.json, plan/shots.json and the on-screen descriptions below: the running order a
// reviewer reads (time, what is on screen, what is said). Run after audio/plan.py.   node scripts/storyboard.mjs
import fs from "node:fs";

const plan = JSON.parse(fs.readFileSync("plan/PLAN.json", "utf8"));
const shots = Object.fromEntries(JSON.parse(fs.readFileSync("plan/shots.json", "utf8")).shots.map((s) => [s.id, s]));
const facts = JSON.parse(fs.readFileSync("plan/facts.json", "utf8")).values;
const fps = plan.meta.fps;
const ts = (f) => { const s = f / fps; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };

const DESC = {
  ColdAsk: "Dark screen. Mono label 'Support ticket · a reply from the vendor'. The words 'Can you attach your logs?' in a large serif, each word lighting up as it is spoken, numbered 01 to 05.",
  ColdLog: "A trace file (synthetic lines in mono). As the words are spoken, the token, the cookies and the email address light up amber and red with tags 'session token', 'cookie', 'email address'. On 'attach', the file slides into a box labelled 'The vendor's support desk'; on 'attack surface' the box outlines red: 'attack surface + 1'.",
  ColdCross: "A thin vertical boundary line draws: 'Local' on the left, 'Crossed' on the right (the Inspector's own layout). The file sits left, 'stays here'. A question travels in, in plain words with its probe under it: 'How many requests failed sign-in?' / count() where status == 401. On 'Answers cross' the answer 'between 5 and 19' crosses to the right and turns the accent colour (chime).",
  Title: "Title card over a dimmed frame of the S02 portal panel (so Atlassian UI is on screen from here): 'Veil' in a large serif; 'Answers cross. Data doesn't.'; mono 'A Forge app for Jira and Jira Service Management'; then 'Context across the company boundary. Confidence in what crossed.'",
  Cast: "Boundary line in the middle. Left: HARBOR BANK, 'the customer', veil-dev.atlassian.net, 'Daniel, security lead', tag 'trace.har does not leave'. Right: NORTHWIND, 'the vendor', veil-partner.atlassian.net, 'Priya, support engineer', 'and a diagnostic agent'.",
  Labels: "Insert: three columns that light as each label is named. PUBLIC: status, path, kind, time, 'Free to ask about'. SECRET: cookie, authorization, set-cookie, 'Three narrow answer shapes, charged in bits'. SEALED: query(\"email\"), x-user, 'Never used in any answer'. Fine print: '{records} records · {secret} Secret values · {sealed} Sealed values, counted in Daniel's browser. Detection can miss things; protection depends on the labels.'",
  Gate: "Insert, 'Three kinds of question · checked from the text alone' and 'trace.har: not read yet'. Three real probes in code boxes; a read-line sweeps each one, then its verdict: (1) status == 401 count → PUBLIC · 0 bits · may leave. (2) header(\"cookie\") == \"…\" count → SECRET · 2 bits · may leave, charged, with 'Filter on a Secret, and the count is Secret.' on 'secret too'. (3) query(\"email\") == … exists → SEALED · refused. Fine print: 'Property-tested: files that differ only in Secret or Sealed values give the same free answers.'",
  Ledger: "Insert: 'Harbor's budget for Northwind · this ticket · in bits' as 16 cells. On 'meter' one fills amber: same(first.header(\"cookie\"), last.header(\"cookie\")) as bool · 1 bit · 15 left. Then 'Charged before the answer exists: Yes or No → 1 bit' and, on 'refunded', 'Declined or failed: shown as withheld · still charged'. Fine print: 'After 16 bits of answers, guessing a 128-bit token is still at least as hard as guessing a 112-bit one. A 4-digit code would be found, so short or guessable values are protected only when Sealed.'",
  Model: "Insert: boundary line. Left, the file in Harbor's browser. Right, 'Language model · optional', fed three chips as they are named: 'ticket text', 'question list', 'typed answers'. On 'Never the file', a red tag 'file content · never' bounces off the boundary. Code line: 'type GatedHistory = readonly GatedAnswer[]'. Fine print, if S18: 'In this film no model answered a step. Through MCP, Veil's tools return verdicts and typed answers, never file content.'; otherwise (gs.limit.model): 'When an outside model is used, ticket text and answers are sent to it. In this film no model answered a step.'",
  Proof: "Insert: boundary line. Left, 'Northwind's browser · stays here': three blurred bars that read 'not the tasks', 'not the estimates', 'not the names' as spoken. Right, 'What Harbor's site learns · after it verifies': the ladder 3 5 7 10 14 21 28 42 56 with 14 lit on 'fourteen' (soft stamp), 'within 14 working days', then 'signed head · the size and fingerprint of Northwind's history, signed'. Fine print: 'Groth16 over a Circom 2 circuit of 86,820 constraints that counts assigned people. Development setup, not production-secure.', 'Proving in Northwind's browser: 21.9 s the first time, 11.1 s once its files are cached (measured 2026-12-18).', 'The one-file verifier, veil-verifier.html, checks the signature, the history entry, the step and the proof, offline.'",
  Log: "Insert: 'Northwind's witness log · append-only · Poseidon Merkle tree'. Eight work-event leaves (NWF-2 created, estimate 3d, blocks NWF-9, … and 'plan for NWF-9', which lights mint on 'step': the entry the date is checked against) hash up to a root. On 'signed': 'head · size 8 · root · signed with Northwind's Ed25519 key', then 'pinned by Harbor when it arrived'. On 'rewrite': the leaf 'NWF-5 done' becomes 'edited in place', its path and the root turn red, 'later rewrite: detected'. If ANCHOR: 'Public timestamp · RFC 3161 · FreeTSA — this fingerprint existed by then, by the clock of the time-stamp service'. Fine print: 'History shows records were not changed afterwards. It cannot show they were accurate. Each partner checks only against the fingerprints it received.'",
  Forge: "Diagram: 'One Forge app, two installs: Harbor on development, Northwind on production · Custom UI'. Left block veil-dev.atlassian.net, Harbor Bank: jiraServiceManagement:portalRequestDetailPanel, jira:globalPage (Veil · Inspector), graph:connector (dates into Teamwork Graph), storage (ledger · log · Inspector rows). Right block veil-partner.atlassian.net, Northwind: jira:issuePanel (Diagnose), trigger (Jira issue events into the log), scheduledTrigger (hourly · the daily check), MCP tools (four, for outside AI agents). Each bonus module not captured live is dimmed and reads '· not shown live'. Between them 'webtrigger · signed, encrypted envelopes'. Fine print: 'Egress declared at install: partner web triggers · freetsa.org (public timestamps) · model hosts, called only if a key is set · any host (the code uses it for one identity-file request).' and '" + `${facts.tests} and ${facts.circuitTests}, all passing.'`,
  Impact: "Four typographic rows that land as spoken: WHO IT'S FOR 'Vendors selling to banks and hospitals, whose customers can't send logs'; WHY IT PAYS 'Tickets stuck on “we can't send that” move, without holding anyone's session tokens'; FOR THE CUSTOMER 'The security lead signs off from one page'; WHY NOW 'Support is moving to AI agents. The checklist agent you watched found the cause without being handed the data.' Then FIRST STEP 'Install on both sites, pair once, drop in one trace file'. Last, in italic: 'Context, without the data. Confidence, on one page.'",
  End: "End card: 'Veil' · 'Answers cross. Data doesn't.' · 'Built on Forge · Jira · Jira Service Management · Teamwork Graph · Atlassian MCP' (the last two only when filmed live). Fine print: 'Harbor Bank and Northwind are fictional. The Atlassian sites and the app are real; the trace file was generated for the demo.'",
};

const screenOf = (s) => {
  let screen;
  if (s.kind === "act") screen = `Act card: '${s.num}. ${s.title}'.`;
  else if (s.kind === "live" || s.kind === "split") {
    const ids = [s.slot, s.left, s.right].filter(Boolean);
    const lab = (s.label ? [s.label] : s.labels ?? []).map((l) => `${l.site} (${l.who}: ${l.where})`).join(" | ");
    const spec = ids.map((id) => shots[id] ?? shots[id.replace(/[A-Z]$/, "")]).filter(Boolean);
    const uniq = [...new Map(spec.map((x) => [x.id, x])).values()];
    screen = `LIVE${s.kind === "split" ? " split screen, data owner on the left of the boundary line" : ""}: ${lab}. ${uniq.map((x) => `${x.title}. Must show: ${x.mustShow.map((m) => m.replace(/\s*\[[^\]]+\]/g, "")).join("; ")}`).join(" / ")}`;
    if (s.overlay === "Tally") screen += " Overlay 'What crossed on this ticket', tags landing word by word: Ranges · Yes or no · Fingerprints · Two dates (mint), No file · No tasks (red).";
    if (s.overlay === "Net") screen += " Overlay (only if NET): 'Network, while the file was read: {n} requests · largest body {x} · the file {y}', from the take's own network log.";
  } else if (s.comp === "Card" && s.card) {
    const c = s.card, fill = (x) => x.replace(/\{(\w+)\}/g, (m, k) => facts[k] ?? m);
    screen = `${s.pair ? "Fallback card (shown only when the live beat was not captured)" : "Card"}: mono '${fill(c.kicker)}'; title '${fill(c.title)}'; rows that light as named: ${c.rows.map((r) => `${fill(r.k)} — '${fill(r.v)}'`).join("; ")}. ${c.code ? ` Then, on '${c.code.w}', one real source line in a mint box: '${c.code.text}' (${c.code.caption}).` : ""} Honest chip top right: '${fill(c.note)}'.`;
  } else screen = DESC[s.comp] ?? s.comp;
  const chips = s.chips?.length ? ` Chips: ${s.chips.map((c) => (typeof c === "string" ? `'${c}'` : `'${c.text}'`)).join(", ")}.` : "";
  return screen + chips;
};
const rows = plan.shots.map((s) => {
  const said = plan.lines.filter((l) => l.shot === s.id).map((l) => `“${l.text}”`).join(" ");
  return `| ${ts(s.from)}–${ts(s.to)} | ${s.id} | ${screenOf(s)} | ${said || "(no narration)"} |`;
});
// The other half of each pair: the shots this cut does not use, with the lines they would speak, so one file shows both versions.
const timeline = JSON.parse(fs.readFileSync("plan/timeline.json", "utf8"));
const script = JSON.parse(fs.readFileSync("plan/script.json", "utf8"));
const used = new Set(plan.shots.map((s) => s.id));
const others = timeline.shots.filter((s) => s.pair && !used.has(s.id)).map((s) => {
  const pairs = [].concat(s.pair);
  const at = plan.shots.filter((x) => pairs.includes(x.id));
  const cond = [s.unless !== undefined && `${[].concat(s.unless).join(" and ")} not captured`, s.if && `${s.if} captured`].filter(Boolean).join(", ");
  const said = script.lines.filter((l) => l.shot === s.id).map((l) => `“${l.text}”`).join(" ");
  const when = at.length ? `${ts(Math.min(...at.map((x) => x.from)))}–${ts(Math.max(...at.map((x) => x.to)))}` : "—";
  return `| ${when} | ${s.id} (when ${cond}; replaces ${pairs.join(" + ")}) | ${screenOf(s)} | ${said} |`;
});

const md = `# Veil film — storyboard (generated)

Generated by \`scripts/storyboard.mjs\` from \`plan/PLAN.json\`. Runtime ${ts(plan.meta.totalFrames)} (${plan.meta.seconds} s) with flags ${JSON.stringify(plan.meta.flags)}${plan.meta.allConditionals ? " (every conditional beat kept)" : plan.meta.noConditionals ? " (every conditional beat replaced by its fallback)" : ""}. Each conditional beat and its fallback take the same time (timeline \`pair\`), so the length hardly depends on which live slots were captured (audio/plan.py --all and --none print both ends). Voice: ${plan.meta.voice} (edge-tts). Burned-in captions throughout. 1920 x 1080, 30 fps.

Visual system: near-black background, one thin vertical boundary line as the recurring motif (Local on the left, Crossed on the right, as in Veil's Inspector), Instrument Serif for display, IBM Plex Sans and Mono for words and code. Accent colours carry meaning and always come with a word: mint = crossed, amber = Secret (charged), red = Sealed or refused. Live clips sit in a thin frame with a lower-third naming the site, the company and the surface; honest-editing chips ('Demo control', 'Waits shortened') top right.

| Time | Shot | On screen | Narration |
| --- | --- | --- | --- |
${rows.join("\n")}

## The other version of each conditional beat

Each row takes the place, and the time, of the shot named in brackets when its flag in \`plan/live.json\` is the other way.

| Time | Shot | On screen | Narration |
| --- | --- | --- | --- |
${others.join("\n")}
`;
fs.writeFileSync("plan/storyboard.md", md, "utf8");
console.log(`plan/storyboard.md: ${rows.length} shots, ${ts(plan.meta.totalFrames)}`);
