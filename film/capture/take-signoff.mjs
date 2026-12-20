// Take 3, Act III (slots S16, then S14 with S14D inside it, then S15): the Inspector at Harbor, the limits page, closing the exchange and exporting the
// signed transcript; then about:blank on the site, and the transcript checked in the one-file verifier opened from disk.
//   node capture/take-signoff.mjs --state <storage-state.json> [--headless] [--strict]
import fs from "node:fs";
import path from "node:path";
import { choosePartner, click, FILM, find, hold, mark, runTake, step, still, tx, url, waitText } from "./lib.mjs";

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;

await runTake("signoff", ["dev"], async (take, T) => {
  const dev = take.page.dev;
  await dev.goto(url(URLS.devVeilPage, T), { waitUntil: "domcontentloaded" });
  // 2026-12-20 order: the limits tab first (S16), so that S15 (export, about:blank, the verifier) runs straight on from the
  // Inspector. Leaving the Inspector resets its partner and ticket, and export and close need both.
  await step(take, "limits tab", () => click(dev, tx("tx.nav.proves"), 60000));
  await step(take, "limits drawn", () => waitText(dev, tx("tx.proves.title"), 30000));
  mark(take, "S16", "start");
  await hold(take, 2);
  await dev.mouse.move(960, 600);
  await dev.mouse.wheel(0, 700);
  await hold(take, 3);
  await still(take, "dev", "P05");
  mark(take, "S16", "end");

  await step(take, "Inspector tab", () => click(dev, tx("tx.nav.inspector")));
  await step(take, "Inspector drawn", () => waitText(dev, tx("tx.insp.title"), 60000));
  // The picker opens on the first partner (an old pairing), and export and close need a ticket, so Harbor picks Northwind and
  // narrows to the support act's ticket before the shot starts.
  await step(take, "Harbor picks Northwind", () => choosePartner(dev, T.northwindOnDev));
  await step(take, "ticket key", async () => {
    const box = await find(dev, (fr) => fr.getByLabel(tx("tx.insp.ticket"), { exact: true }), 8000);
    if (!box) return false;
    await box.fill(T.requestKey);
    return true;
  });
  await hold(take, 4);
  await dev.mouse.move(960, 600);
  await dev.mouse.wheel(0, -2000);
  await hold(take, 1);
  mark(take, "S14", "start");
  await hold(take, 3);
  await dev.mouse.wheel(0, 500);
  await hold(take, 2);
  await still(take, "dev", "P04");
  // The table shows row kinds, not question text, so each row's Details is opened until the drawer names 401; that row is
  // then opened again inside the S14D marks (the search itself is cut in plan/edits.json).
  const details = (fr) => fr.getByRole("button", { name: tx("tx.a11y.details") });
  let hit = -1, hitFrame = null;
  await step(take, "find the 401 row", async () => {
    if (!(await find(dev, details, 10000))) return false;
    for (const frame of dev.frames()) {
      const n = await details(frame).count().catch(() => 0);
      for (let i = 0; i < n && hit < 0; i++) {
        await details(frame).nth(i).click();
        const dlg = frame.getByRole("dialog").first();
        await dlg.waitFor({ timeout: 5000 }).catch(() => {});
        for (let k = 0; k < 6 && hit < 0; k++) { // the question text can arrive after the drawer opens
          if (/401/.test((await dlg.textContent().catch(() => "")) ?? "")) hit = i; else await sleepMs(500);
        }
        await dev.keyboard.press("Escape");
        await sleepMs(400);
      }
      if (hit >= 0) { hitFrame = frame; break; }
    }
    return hit >= 0;
  });
  // S14D (used only when S15 is not captured): one row opened, the record itself. Long enough for N29B (about 7 s).
  mark(take, "S14D", "start", "the 401 row's drawer");
  await step(take, "open the 401 row", async () => { await details(hitFrame).nth(hit).click(); return true; });
  await hold(take, 4);
  await dev.mouse.wheel(0, 300);
  await hold(take, 4);
  mark(take, "S14D", "end");
  await dev.keyboard.press("Escape");
  await step(take, "show the transcript", () => click(dev, tx("tx.insp.load")));
  await step(take, "close this exchange", () => click(dev, tx("tx.insp.close"), 30000));
  await step(take, "closed", () => waitText(dev, tx("tx.insp.close.done"), 60000));
  await hold(take, 2);
  mark(take, "S14", "end");

  mark(take, "S15", "start", "export");
  const file = path.join(take.dir, "transcript.json");
  await step(take, "export transcript", async () => {
    const btn = await find(dev, (fr) => fr.getByRole("button", { name: tx("tx.insp.export.json"), exact: true }), 20000);
    if (!btn) return false;
    const [download] = await Promise.all([dev.waitForEvent("download", { timeout: 30000 }), btn.click()]);
    await download.saveAs(file);
    return true;
  });
  await hold(take, 1);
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
