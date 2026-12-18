// Offline self-test of capture/lib.mjs: no Atlassian page, no storage state. A local page with a nested frame stands in for a
// Forge Custom UI panel. Checks: a control is found inside a frame, a file goes through the file chooser, the network watch
// counts requests without bodies or headers, marks are written, the video is saved, and the page ends on about:blank.
//   node capture/selftest.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { click, closeTake, FILM, find, mark, netWatch, step, still, waitText } from "./lib.mjs";

const dir = path.join(FILM, "out", "selftest");
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const sample = path.join(dir, "sample.har");
fs.writeFileSync(sample, JSON.stringify({ log: { entries: [] } }));
const inner = `<button onclick="document.body.insertAdjacentHTML('beforeend','<p>Likely cause</p>')">Diagnose</button>
<button id=c>Choose a file</button><input id=f type=file style=display:none>
<script>c.onclick=()=>f.click();f.onchange=()=>document.body.insertAdjacentHTML('beforeend','<p>58 records. 160 Secret values</p>')</script>`;
const html = `<h1>Host page</h1><iframe width=800 height=400 srcdoc="${inner.replace(/"/g, "&quot;")}"></iframe>`;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const take = { name: "selftest", dir, browser, ctx: { p: ctx }, page: { p: page }, t0: { p: Date.now() }, marks: [], net: {}, opts: { slow: 0.2, flags: new Set(["strict"]) }, closed: false };
const fail = (m) => { console.error(`selftest FAILED: ${m}`); process.exitCode = 1; };
try {
  await page.setContent(html);
  mark(take, "T1", "start");
  await netWatch(take, "p", "T1", async () => {
    await step(take, "choose file", async () => {
      const btn = await find(page, (fr) => fr.getByRole("button", { name: "Choose a file" }), 5000);
      if (!btn) return false;
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), btn.click()]);
      await chooser.setFiles(sample);
      return true;
    });
    await step(take, "summary", () => waitText(page, /records\. .*Secret values/, 5000));
  }, fs.statSync(sample).size);
  await step(take, "Diagnose in a frame", () => click(page, "Diagnose", 5000));
  await step(take, "result", () => waitText(page, "Likely cause", 5000));
  await still(take, "p", "T1");
  mark(take, "T1", "end");
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await closeTake(take);
}
const marks = JSON.parse(fs.readFileSync(path.join(dir, "marks.json"), "utf8"));
if (marks.marks.length !== 2) fail("marks not written");
if (!fs.existsSync(path.join(dir, "p.webm")) || fs.statSync(path.join(dir, "p.webm")).size < 1000) fail("video not saved");
if (!fs.existsSync(path.join(dir, "T1.png"))) fail("still not saved");
if (JSON.stringify(marks.net).includes("cookie")) fail("network log mentions cookies");
if (page.url() !== "about:blank") fail(`page ended on ${page.url()}`);
if (!process.exitCode) console.log(`selftest ok (${dir})`);
