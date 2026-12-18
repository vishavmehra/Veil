// Take 1, Act I (slots S02 to S07): the customer reads the trace file in the portal panel at Harbor (veil-dev) while the
// vendor's issue panel at Northwind (veil-partner) runs the agent; both windows record at once so S04 and S07 share a clock.
//   node capture/take-support.mjs --state <storage-state.json> [--targets capture/targets.json] [--headless] [--strict]
// Ends on about:blank in both windows, even on error. Plan B (guided demo on one site) is done by hand; see capture/README.md.
import fs from "node:fs";
import path from "node:path";
import { click, FILM, find, front, hold, mark, netWatch, runTake, step, still, tx, typeInto, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;
const TOKEN = 'from requests return header("authorization")';
const EMAIL = 'from requests where query("email") == "ana@harbor.example" return exists() as bool';
const COOKIE = 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool';

await runTake("support", ["dev", "partner"], async (take, T) => {
  const dev = take.page.dev, partner = take.page.partner;
  const har = path.resolve(FILM, T.harFile);
  const harBytes = fs.statSync(har).size;

  // Both pages load first (loading is not filmed), then the slots begin.
  // Matching ticket keys link the two sides: Harbor's portal request and Northwind's issue are both SUPP-1 (targets.json).
  await partner.goto(url(URLS.partnerIssue, T), { waitUntil: "domcontentloaded" });
  await dev.goto(url(URLS.devPortalRequest, T), { waitUntil: "domcontentloaded" });
  await front(take, "dev");
  await step(take, "portal panel drawn", () => waitText(dev, tx("tx.portal.drop"), 60000));

  mark(take, "S02", "start");
  await hold(take, 1.5);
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
  await hold(take, 2);
  await still(take, "dev", "P01");
  await step(take, "allow questions", () => click(dev, tx("tx.portal.accept")));
  await hold(take, 1.5);
  mark(take, "S02", "end");

  await step(take, "issue panel drawn", () => waitText(partner, tx("tx.panel.title"), 60000));
  mark(take, "S03", "start");
  await hold(take, 1.5);
  await step(take, "keep going", async () => { const box = await find(partner, (fr) => fr.getByLabel(tx("tx.panel.agent.auto")), 3000); if (box && !(await box.isChecked())) await box.check(); return true; });
  await step(take, "Diagnose", () => click(partner, tx("tx.panel.run-agent")));
  await hold(take, 3);
  mark(take, "S03", "end");

  mark(take, "S04", "start", "questions at Harbor, answers at Northwind");
  await front(take, "dev"); // Harbor's panel must be visible for the questions to reach it and the answers to leave
  await hold(take, 2);
  await front(take, "partner");
  await step(take, "diagnosis", () => waitText(partner, tx("tx.panel.diagnosis.title"), 180000));
  mark(take, "S04", "end");

  mark(take, "S05", "start");
  const cause = await find(partner, (fr) => fr.getByText(tx("tx.panel.diagnosis.title")), 3000);
  await cause?.scrollIntoViewIfNeeded();
  await hold(take, 3.5);
  await still(take, "partner", "P02");
  mark(take, "S05", "end");

  mark(take, "S06", "start");
  await step(take, "open 'Ask your own question'", () => click(partner, tx("tx.panel.write-probe")));
  await step(take, "type the token question", () => typeInto(partner, "question", TOKEN, take));
  await step(take, "refused read-back", () => waitText(partner, tx("tx.panel.draft.refused"), 10000));
  await hold(take, 2.5);
  await step(take, "type the email question", () => typeInto(partner, "question", EMAIL, take));
  await step(take, "send the email question", () => click(partner, tx("tx.panel.send")));
  await step(take, "refusal listed", () => waitText(partner, /Refused/, 60000));
  await hold(take, 2.5);
  mark(take, "S06", "end");

  mark(take, "S07", "start");
  await step(take, "type the cookie question", () => typeInto(partner, "question", COOKIE, take));
  await step(take, "released read-back", () => waitText(partner, tx("tx.panel.draft.ok"), 10000));
  await hold(take, 1.5);
  await step(take, "send the cookie question", () => click(partner, tx("tx.panel.send")));
  // The customer's panel polls only while its window is in front and in use (B-53 back-off up to 60 s): bring it up first.
  await front(take, "dev");
  await step(take, "cost at Harbor", () => waitText(dev, tx("tx.portal.probe.cost"), 90000));
  await front(take, "partner");
  await step(take, "answer at Northwind", () => waitText(partner, /^(Yes|No)$/, 60000));
  await hold(take, 2.5);
  mark(take, "S07", "end");
});
