// Take 1, Act I (slots S02 to S07): the customer reads the trace file in the portal panel at Harbor (veil-dev) while the
// vendor's issue panel at Northwind (veil-partner) runs the agent; both windows record at once so S04 and S07 share a clock.
//   node capture/take-support.mjs --state <storage-state.json> [--targets capture/targets.json] [--headless] [--strict]
// Ends on about:blank in both windows, even on error. Plan B (guided demo on one site) is done by hand; see capture/README.md.
import fs from "node:fs";
import path from "node:path";
import { center, choosePartner, click, FILM, find, front, hold, mark, netWatch, runTake, step, still, tx, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;
const TOKEN = 'from requests return header("authorization")';
const EMAIL = 'from requests where query("email") == "ana@harbor.example" return exists() as bool';
const COOKIE = 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool';

/** Types a question into the panel's question box (the textarea, not the English box above it). */
async function typeProbe(page, text, take) {
  const box = await find(page, (fr) => fr.locator("textarea"), 8000);
  if (!box) return false;
  await box.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "smooth" }));
  await new Promise((r) => setTimeout(r, 700));
  await box.click();
  await box.fill("");
  await box.pressSequentially(text, { delay: Math.round(28 * (take?.opts.slow ?? 1)) });
  return true;
}

/** Keeps Harbor's panel in use while Northwind waits: pointer moves over its frame bring the next poll forward (B-53). */
function nudge(page) {
  const id = setInterval(async () => {
    try {
      const loc = await find(page, (fr) => fr.getByText("Questions", { exact: true }), 1000);
      const box = await loc?.boundingBox();
      if (box && box.y > 60 && box.y < 1040) await page.mouse.move(box.x + 10 + Math.random() * 100, box.y + 4 + Math.random() * 8);
    } catch { /* the frame redrew; the next tick finds it again */ }
  }, 4000);
  return () => clearInterval(id);
}

const ANSWERS = (fr) => fr.locator('section[aria-labelledby="answers-h"]');

await runTake("support", ["dev", "partner"], async (take, T) => {
  const dev = take.page.dev, partner = take.page.partner;
  const har = path.resolve(FILM, T.harFile);
  const harBytes = fs.statSync(har).size;

  // Both pages load first (loading is not filmed), then the slots begin.
  // Matching ticket keys link the two sides: Harbor's portal request and Northwind's issue have matching keys (targets.json).
  await partner.goto(url(URLS.partnerIssue, T), { waitUntil: "domcontentloaded" });
  await dev.goto(url(URLS.devPortalRequest, T), { waitUntil: "domcontentloaded" });
  await front(take, "dev");
  await step(take, "portal panel drawn", () => waitText(dev, tx("tx.portal.drop"), 150000));

  mark(take, "S02", "start");
  await hold(take, 1.5);
  await center(dev, (fr) => fr.getByText(tx("tx.portal.drop")));
  await netWatch(take, "dev", "S02", async () => {
    await step(take, "choose the sample file", async () => {
      const btn = await find(dev, (fr) => fr.getByRole("button", { name: tx("tx.portal.choose") }), 10000);
      if (!btn) return false;
      const [chooser] = await Promise.all([dev.waitForEvent("filechooser"), btn.click()]);
      await chooser.setFiles(har);
      return true;
    });
    await step(take, "summary line", () => waitText(dev, tx("tx.portal.summary"), 60000));
  }, harBytes);
  await center(dev, (fr) => fr.getByText(tx("tx.portal.summary")));
  await hold(take, 2);
  await still(take, "dev", "P01");
  await center(dev, (fr) => fr.getByRole("button", { name: tx("tx.portal.accept") }));
  await step(take, "allow questions", () => click(dev, tx("tx.portal.accept")));
  // The portal's meter ("0 of 16 used") is drawn only once the first question arrives (seen 2026-12-19), so S02 ends on "Saved.".
  await hold(take, 2);
  mark(take, "S02", "end");

  // Jira sometimes leaves a Forge panel on its skeleton (seen twice on 2026-12-19): one reload, unfilmed, before S03.
  await front(take, "partner");
  await step(take, "issue panel drawn", async () => {
    if (await waitText(partner, tx("tx.panel.title"), 40000)) return true;
    console.log("[support] panel still loading: one reload");
    await partner.reload({ waitUntil: "domcontentloaded" });
    return waitText(partner, tx("tx.panel.title"), 90000);
  });
  // The picker starts on its first entry (after the guided demo, the loopback "Demo supplier"): choose Harbor, unfilmed.
  // Since production 2.4.0 the panel lists partners from the backend (B-18 fixed, seen live 2026-12-19 on a fresh browser).
  await step(take, "choose Harbor in the partner picker", () => choosePartner(partner, T.harborOnPartner, 30000));
  mark(take, "S03", "start");
  await hold(take, 1.5);
  await step(take, "keep going", async () => { const box = await find(partner, (fr) => fr.getByLabel(tx("tx.panel.agent.auto")), 3000); if (box && !(await box.isChecked())) await box.check(); return true; });
  await step(take, "Next question from the agent", () => click(partner, tx("tx.panel.agent.next")));
  await hold(take, 9);
  mark(take, "S03", "end");

  mark(take, "S04", "start", "questions at Harbor, answers at Northwind");
  await front(take, "dev"); // Harbor's panel must be visible for the questions to reach it and the answers to leave
  await center(dev, (fr) => fr.getByText("Questions", { exact: true }), "start");
  await hold(take, 2);
  await front(take, "partner");
  // Northwind's answers list, so each typed answer is seen arriving.
  await center(partner, ANSWERS, "start", 20000);
  let stop = nudge(dev);
  await step(take, "diagnosis", () => waitText(partner, tx("tx.panel.diagnosis.title"), 180000));
  stop();
  mark(take, "S04", "end");

  mark(take, "S05", "start");
  await center(partner, (fr) => fr.getByText(tx("tx.panel.diagnosis.title")), "start");
  await hold(take, 6.5);
  await still(take, "partner", "P02");
  mark(take, "S05", "end");

  mark(take, "S06", "start");
  await step(take, "type the token question", () => typeProbe(partner, TOKEN, take));
  await step(take, "refused read-back", () => waitText(partner, tx("tx.panel.draft.refused"), 10000));
  await hold(take, 2.5);
  await step(take, "type the email question", () => typeProbe(partner, EMAIL, take));
  // Since 2.4.0 the read-back says "would be refused" for a question that types but depends on a Sealed field.
  await step(take, "email read-back refused", () => waitText(partner, tx("tx.panel.draft.refused"), 10000));
  await hold(take, 2);
  await step(take, "send the email question", () => click(partner, tx("tx.panel.send")));
  // Refused by Northwind's own gate (the rule is shown) or by Harbor's side (no rule): either way a Refused row is listed.
  const REFUSED = /Refused: the answer would depend on a Sealed field|refused this question/;
  stop = nudge(dev);
  await step(take, "refusal listed", async () => (await find(partner, (fr) => ANSWERS(fr).getByText(REFUSED), 90000)) !== null);
  stop();
  await center(partner, (fr) => ANSWERS(fr).getByText(REFUSED).first());
  await hold(take, 2.5);
  await center(partner, (fr) => fr.getByText(/of 16 used/));
  await hold(take, 1.5);
  mark(take, "S06", "end");

  mark(take, "S07", "start");
  await step(take, "type the cookie question", () => typeProbe(partner, COOKIE, take));
  await step(take, "released read-back", () => waitText(partner, tx("tx.panel.draft.ok"), 10000));
  await hold(take, 1.5);
  await step(take, "send the cookie question", () => click(partner, tx("tx.panel.send")));
  // The customer's panel polls only while its window is in front and in use (B-53 back-off up to 60 s): bring it up first.
  await front(take, "dev");
  await step(take, "cost at Harbor", () => waitText(dev, tx("tx.portal.probe.cost"), 90000));
  await center(dev, (fr) => fr.getByText(tx("tx.portal.probe.cost")).last());
  await front(take, "partner");
  stop = nudge(dev);
  await step(take, "answer at Northwind", async () => (await find(partner, (fr) => ANSWERS(fr).getByText(/^(Yes|No)$/), 90000)) !== null);
  stop();
  await center(partner, (fr) => ANSWERS(fr).getByText(/^(Yes|No)$/).first());
  await hold(take, 2.5);
  mark(take, "S07", "end");
});
