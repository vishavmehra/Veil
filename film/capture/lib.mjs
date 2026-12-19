// Shared capture helpers for the live takes (Phase 2). Rules this file enforces, from the film brief and B-53:
//  - the owner's Playwright storage state is read from the path given with --state; it is never printed, copied or written
//    anywhere (and never into film/);
//  - every page is recorded at 1920 x 1080 (recordVideo) and PNG stills are taken on request;
//  - every take ends with every page on about:blank and the context closed, even on error or Ctrl+C, because an open Veil page
//    keeps reading Forge storage, which costs money on the free plan;
//  - each step is automated against copy.ts wording inside the Forge frames; when a locator is not found and the terminal is
//    interactive, the operator does that step by hand and presses Enter, so a take survives a changed layout.
// Marks (slot start and end, seconds from each page's video start) go to out/captures/<take>/marks.json; capture/cut.mjs cuts
// public/captures/<slot>.mp4 from them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

export const FILM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VIEW = { width: 1920, height: 1080 };

export function args(argv = process.argv.slice(2)) {
  const out = { flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") && ["--state", "--targets", "--out", "--slow", "--site", "--slots", "--path"].includes(a)) out[a.slice(2)] = argv[++i];
    else if (a.startsWith("--")) out.flags.add(a.slice(2));
  }
  if (!out.state) throw new Error("--state <path to the owner's Playwright storage-state file> is required (kept outside film/)");
  // The main checkout holds every worktree, so "outside the repository" is checked against it, not only film/.
  const repo = path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: FILM, encoding: "utf8" }).trim());
  for (const dir of [repo, path.dirname(FILM)]) {
    const r = path.relative(dir, path.resolve(out.state));
    if (!r.startsWith("..") && !path.isAbsolute(r)) throw new Error("the storage-state file must live outside the repository so it can never be committed");
  }
  if (!fs.existsSync(out.state)) throw new Error("the storage-state file named with --state does not exist");
  out.targets = JSON.parse(fs.readFileSync(out.targets ?? path.join(FILM, "capture", "targets.json"), "utf8"));
  out.out = out.out ?? path.join(FILM, "out", "captures");
  out.slow = Number(out.slow ?? 1);
  return out;
}

// static/shared/copy.ts is the one source of UI wording (Node 24 strips its types on import), so the locators follow the app.
const { COPY: APP, VERIFIER_COPY } = await import(pathToFileURL(path.join(FILM, "..", "static", "shared", "copy.ts")).href);
const COPY = { ...APP, ...VERIFIER_COPY };
/**
 * A copy.ts string: the text itself, or a RegExp when it has {placeholders}. A placeholder named in `vals` matches that
 * value exactly (e.g. tx("tx.bound.verified", { b: 21 }) waits for the new step, not the old one); the rest match any text.
 * Unknown ids throw.
 */
export function tx(id, vals = {}) {
  const s = COPY[id];
  if (s === undefined) throw new Error(`copy.ts has no "${id}"`);
  if (!/\{\w+\}/.test(s)) return s;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(s.split(/(\{\w+\})/).map((x, i) => (i % 2 === 0 ? esc(x) : x.slice(1, -1) in vals ? esc(String(vals[x.slice(1, -1)])) : ".+?")).join(""));
}

/** Fills {placeholders} in a URL pattern from targets.json. */
export const url = (pattern, targets) => pattern.replace(/\{(\w+)\}/g, (_, k) => {
  if (targets[k] === undefined) throw new Error(`targets.json has no "${k}"`);
  return encodeURIComponent(String(targets[k]));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Opens one recorded browser context per page name (two windows record at once for split shots) and returns the take.
 * `pages` is e.g. ["dev", "partner"]. Nothing about the storage state is logged.
 */
export async function openTake(name, pages, opts) {
  const dir = path.join(opts.out, name);
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: opts.flags.has("headless"), args: ["--window-size=1920,1160", "--force-device-scale-factor=1",
    // Two full-size windows cover each other. Veil's panels pause polling when their page is hidden (B-53), so a covered
    // window must not count as hidden or the customer's answer never arrives.
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  const take = { name, dir, browser, ctx: {}, page: {}, t0: {}, marks: [], net: {}, opts, closed: false };
  for (const p of pages) {
    const ctx = await browser.newContext({ storageState: opts.state, viewport: VIEW, deviceScaleFactor: 1, recordVideo: { dir, size: VIEW }, acceptDownloads: true });
    const page = await ctx.newPage();
    take.t0[p] = Date.now();
    take.ctx[p] = ctx;
    take.page[p] = page;
  }
  const bail = async () => { await closeTake(take); process.exit(130); };
  process.once("SIGINT", bail);
  return take;
}

/** Records a slot boundary for every open page (split shots cut the same interval from both videos). */
export function mark(take, slot, edge, note = "") {
  const at = Object.fromEntries(Object.entries(take.t0).map(([p, t]) => [p, (Date.now() - t) / 1000]));
  take.marks.push({ slot, edge, at, note });
  console.log(`[${take.name}] ${slot} ${edge}${note ? ` (${note})` : ""}`);
}

export async function still(take, pageName, id) {
  const file = path.join(take.dir, `${id}.png`);
  await take.page[pageName].screenshot({ path: file });
  console.log(`[${take.name}] still ${id}`);
}

export const hold = (take, seconds) => sleep(seconds * 1000 * take.opts.slow);

/**
 * Brings a window to the front and moves the pointer over it. Call it before waiting on that page: the customer's panel
 * pauses its poll when hidden or idle and backs off to 60 s between unchanged reads, so a covered or idle tab can miss
 * the answer for a minute.
 */
export async function front(take, pageName) {
  const page = take.page[pageName];
  await page.bringToFront();
  await page.mouse.move(960 + Math.round(Math.random() * 40), 600);
}

/** First visible locator, searched in the top document and every frame (Forge Custom UI renders in iframes). */
export async function find(page, make, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const frame of page.frames()) {
      try {
        const loc = make(frame).first();
        if ((await loc.count()) > 0 && (await loc.isVisible())) return loc;
      } catch { /* a frame can detach while it is searched */ }
    }
    await sleep(250);
  }
  return null;
}

export const byText = (text) => (fr) => fr.getByText(text, { exact: typeof text === "string" });
export const byRole = (role, name) => (fr) => fr.getByRole(role, { name, exact: typeof name === "string" });

/** Waits until any frame shows `text` (string or RegExp). Returns false on timeout instead of throwing. */
export async function waitText(page, text, timeout = 30000) {
  return (await find(page, (fr) => fr.getByText(text, { exact: false }), timeout)) !== null;
}

let rl;
const ask = (q) => new Promise((r) => { rl ??= readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, () => r()); });

/**
 * Runs one automated step. If it fails and the terminal is interactive, the operator does it by hand in the recorded window
 * and presses Enter (the recording keeps running, so the footage is still usable). Non-interactive runs fail loudly.
 */
export async function step(take, label, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error("not found");
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : String(e);
    if (!process.stdin.isTTY || take.opts.flags.has("strict")) throw new Error(`${label}: ${why}`);
    await ask(`[${take.name}] could not do "${label}" (${why}). Do it by hand in the window, then press Enter. `);
  }
}

/**
 * Scrolls so the first match sits at the middle ("center") or near the top ("start") of the window, with mouse-wheel
 * steps over the element: Forge frames size themselves to their content, so the page around them is what scrolls, and
 * a wheel reaches it from inside a cross-origin frame where scrollIntoView may not. False if the element is absent.
 */
export async function center(page, make, block = "center", timeout = 8000) {
  const loc = await find(page, make, timeout);
  if (!loc) return false;
  for (let i = 0; i < 3; i += 1) {
    const box = await loc.boundingBox();
    if (!box) return false;
    const want = block === "start" ? 110 : Math.max(110, 540 - box.height / 2);
    const dy = Math.round(box.y - want);
    if (Math.abs(dy) < 40) break;
    await page.mouse.move(Math.min(1880, Math.max(40, box.x + 20)), Math.min(1040, Math.max(80, box.y + Math.min(box.height, 300) / 2)));
    for (let k = 0; k < 6; k += 1) { await page.mouse.wheel(0, dy / 6); await sleep(70); }
    await sleep(500);
  }
  return true;
}

/**
 * Chooses a partner in the first partner picker on the page: the option whose id starts with `prefix` (a short site
 * id such as "facadb16"). Pickers start on their first entry, which after the guided demo is the loopback "Demo supplier".
 */
export async function choosePartner(page, prefix, timeout = 30000) {
  // Since partner names (2026-12-19) an option shows the partner's name, so the option's value (the full id) is matched.
  const sel = await find(page, (fr) => fr.locator(`select:has(option[value^="${prefix}"])`), timeout);
  if (!sel) return false;
  const opts = await sel.locator("option").evaluateAll((os) => os.map((o) => ({ value: o.value, label: o.textContent ?? "" })));
  const hit = opts.filter((o) => o.value.startsWith(prefix));
  if (hit.length !== 1) return false;
  await sel.selectOption(hit[0].value);
  return true;
}

/** Clicks the first control whose accessible name or text matches, in any frame. */
export async function click(page, name, timeout = 20000) {
  const loc = (await find(page, byRole("button", name), timeout)) ?? (await find(page, byRole("tab", name), 2000)) ?? (await find(page, byRole("link", name), 2000)) ?? (await find(page, byText(name), 2000));
  if (!loc) return false;
  await loc.click();
  return true;
}

/** Types into the text box labelled `label` (or the first text box in the frame that shows `label`). */
export async function typeInto(page, label, text, take) {
  const box = (await find(page, (fr) => fr.getByLabel(label, { exact: false }), 8000)) ?? (await find(page, (fr) => fr.getByRole("textbox"), 4000));
  if (!box) return false;
  await box.click();
  await box.fill("");
  await box.pressSequentially(text, { delay: Math.round(28 * (take?.opts.slow ?? 1)) });
  return true;
}

/**
 * Logs what a page sends while `fn` runs: method, host, path (no query string) and body size. Never headers, cookies or
 * bodies. The summary feeds the optional S02 overlay (plan/live.json NET), checked against AT-07 before it is used.
 */
export async function netWatch(take, pageName, label, fn, fileBytes) {
  const page = take.page[pageName];
  const rows = [];
  const on = (req) => {
    let host = "", pathname = "";
    try { const u = new URL(req.url()); host = u.host; pathname = u.pathname; } catch { /* data: or blob: */ }
    if (req.url().startsWith("data:") || req.url().startsWith("blob:")) return;
    rows.push({ method: req.method(), host, path: pathname.slice(0, 120), body: req.postDataBuffer()?.length ?? 0 });
  };
  page.on("request", on);
  try { await fn(); } finally { page.off("request", on); }
  const summary = { label, requests: rows.length, maxBody: rows.reduce((m, r) => Math.max(m, r.body), 0), fileBytes, rows };
  take.net[label] = summary;
  console.log(`[${take.name}] network during ${label}: ${summary.requests} requests, largest body ${summary.maxBody} bytes, file ${fileBytes} bytes`);
  return summary;
}

/** Every page to about:blank, every context closed (videos are written on close), videos renamed, marks saved. */
export async function closeTake(take) {
  if (take.closed) return;
  take.closed = true;
  for (const [p, page] of Object.entries(take.page)) {
    try { await page.goto("about:blank", { timeout: 15000 }); } catch { /* keep closing */ }
    console.log(`[${take.name}] ${p}: about:blank`);
  }
  for (const [p, ctx] of Object.entries(take.ctx)) {
    const video = take.page[p].video();
    try { await ctx.close(); } catch { /* keep closing */ }
    try {
      const src = await video?.path();
      if (src && fs.existsSync(src)) fs.renameSync(src, path.join(take.dir, `${p}.webm`));
    } catch (e) { console.log(`[${take.name}] ${p}: video not saved (${e instanceof Error ? e.message.slice(0, 120) : e})`); }
  }
  try { await take.browser.close(); } catch { /* already closed */ }
  fs.writeFileSync(path.join(take.dir, "marks.json"), JSON.stringify({ take: take.name, marks: take.marks, net: take.net }, null, 1));
  rl?.close();
  console.log(`[${take.name}] closed; marks in ${path.relative(FILM, take.dir)}/marks.json`);
}

/** Runs a take body and always closes it. */
export async function runTake(name, pages, body) {
  const opts = args();
  const take = await openTake(name, pages, opts);
  try {
    await body(take, opts.targets);
  } catch (e) {
    console.error(`[${name}] stopped: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    process.exitCode = 1;
    // Evidence for the bug report: what each window showed when the take stopped.
    for (const [p, page] of Object.entries(take.page)) await page.screenshot({ path: path.join(take.dir, `stopped-${p}.png`) }).catch(() => {});
  } finally {
    await closeTake(take);
  }
}
