// Take 3, Act III (slots S14 with S14D inside it, S16, S15): the Inspector at Harbor, the limits page, closing the exchange and exporting the
// signed transcript; then about:blank on the site, and the transcript checked in the one-file verifier opened from disk.
//   node capture/take-signoff.mjs --state <storage-state.json> [--headless] [--strict]
import fs from "node:fs";
import path from "node:path";
import { click, FILM, find, hold, mark, runTake, step, still, tx, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;

await runTake("signoff", ["dev"], async (take, T) => {
  const dev = take.page.dev;
  await dev.goto(url(URLS.devVeilPage, T), { waitUntil: "domcontentloaded" });
  await step(take, "Inspector tab", () => click(dev, tx("tx.nav.inspector"), 60000));
  await step(take, "Inspector drawn", () => waitText(dev, tx("tx.insp.title"), 60000));
  mark(take, "S14", "start");
  await hold(take, 3);
  await dev.mouse.move(960, 600);
  await dev.mouse.wheel(0, 500);
  await hold(take, 2);
  await still(take, "dev", "P04");
  // S14D (used only when S15 is not captured): one row opened, the record itself. Long enough for N29B (about 7 s).
  mark(take, "S14D", "start", "the 401 row's drawer");
  await step(take, "open the 401 row", async () => { const row = await find(dev, (fr) => fr.getByText(/401/), 5000); if (!row) return false; await row.click(); return true; });
  await hold(take, 4);
  await dev.mouse.wheel(0, 300);
  await hold(take, 4);
  mark(take, "S14D", "end");
  await dev.keyboard.press("Escape");
  await step(take, "close this exchange", () => click(dev, tx("tx.insp.close")));
  await step(take, "closed", () => waitText(dev, tx("tx.insp.close.done"), 60000));
  await hold(take, 2);
  mark(take, "S14", "end");

  await step(take, "limits tab", () => click(dev, tx("tx.nav.proves")));
  mark(take, "S16", "start");
  await step(take, "limits drawn", () => waitText(dev, tx("tx.proves.title"), 30000));
  await hold(take, 2);
  await dev.mouse.wheel(0, 700);
  await hold(take, 3);
  await still(take, "dev", "P05");
  mark(take, "S16", "end");

  await step(take, "back to the Inspector", () => click(dev, tx("tx.nav.inspector")));
  mark(take, "S15", "start", "export");
  const file = path.join(take.dir, "transcript.json");
  await step(take, "export transcript", async () => {
    const btn = await find(dev, (fr) => fr.getByRole("button", { name: tx("tx.insp.export") }), 20000);
    if (!btn) return false;
    const [download] = await Promise.all([dev.waitForEvent("download", { timeout: 30000 }), btn.click()]);
    await download.saveAs(file);
    return true;
  });
  await dev.goto("about:blank");
  const verifier = path.resolve(FILM, T.verifierFile);
  await dev.goto(`file:///${verifier.replace(/\\/g, "/")}`);
  await step(take, "load the transcript", async () => {
    const input = await find(dev, (fr) => fr.locator('input[type="file"]'), 5000);
    if (!input || !fs.existsSync(file)) return false;
    await input.setInputFiles(file);
    return true;
  });
  await step(take, "transcript checked", () => waitText(dev, tx("tx.verifier.transcript.signed.ok"), 20000));
  await hold(take, 4);
  mark(take, "S15", "end");
});
