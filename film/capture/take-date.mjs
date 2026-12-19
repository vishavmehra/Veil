// Take 2, Act II (slots S09 to S11; with --slip, the next-day split S13 (S13L, S13R)): Harbor asks for a verified date, Northwind's
// browser proves it from its Jira plan and sends it, Harbor's site verifies it and comments on the request.
//   node capture/take-date.mjs --state <storage-state.json> [--slip] [--headless] [--strict]
// Without --slip: S09, S10, S11 (and S11G, the comment held longer). With --slip (the day after the slip task was added and the daily check has run): S13L, S13R.
import fs from "node:fs";
import path from "node:path";
import { center, choosePartner, click, FILM, find, front, hold, mark, runTake, step, still, tx, typeInto, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;
// The steps the film says aloud (N20, N22): the take waits for exactly these, so a different step stops it for a look.
const FACTS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "facts.json"), "utf8")).values;
const slip = process.argv.includes("--slip");

await runTake(slip ? "slip" : "date", ["dev", "partner"], async (take, T) => {
  const dev = take.page.dev, partner = take.page.partner;
  if (slip) {
    // One clock for both windows: Harbor's Schedule tab waits on the right while Northwind shows the blocking task in Jira,
    // then proves again on its own Schedule tab (the split shot S13: S13L Northwind, S13R Harbor).
    await dev.goto(url(URLS.devVeilPage, T), { waitUntil: "domcontentloaded" });
    await step(take, "Harbor Schedule tab", () => click(dev, tx("tx.nav.schedule"), 60000));
    await step(take, "Harbor picks Northwind", () => choosePartner(dev, T.northwindOnDev));
    await center(dev, (fr) => fr.locator('section[aria-labelledby="sch-received-h"]'), "start");
    await partner.goto(url(URLS.partnerSlipIssue, T), { waitUntil: "domcontentloaded" });
    await step(take, "slip issue", () => waitText(partner, T.slipSummary, 60000));
    mark(take, "S13", "start", "the blocking task in Jira");
    await hold(take, 4.5);
    await partner.goto(url(URLS.partnerVeilPage, T), { waitUntil: "domcontentloaded" });
    await step(take, "Northwind Schedule tab", () => click(partner, tx("tx.nav.schedule"), 60000));
    await step(take, "Northwind picks Harbor", () => choosePartner(partner, T.harborOnPartner));
    await center(partner, (fr) => fr.locator('section[aria-labelledby="sch-send-h"]'), "start");
    await step(take, "refresh due", () => waitText(partner, tx("tx.bound.supplier.pending"), 30000));
    await hold(take, 2);
    await step(take, "Prepare and send", () => click(partner, tx("tx.bound.start")));
    await step(take, `sent ${FACTS.boundAfter}`, () => waitText(partner, tx("tx.bound.sent.value", { b: FACTS.boundAfter }), 240000));
    await front(take, "dev");
    // Between two sites Harbor's Schedule tab shows the new verified line; "Now within … (was …)" is the guided demo's only.
    await step(take, "Harbor's date moves", () => waitText(dev, tx("tx.bound.verified", { b: FACTS.boundAfter }), 120000));
    await hold(take, 3);
    mark(take, "S13", "end");
    return;
  }
  await partner.goto(url(URLS.partnerVeilPage, T), { waitUntil: "domcontentloaded" });
  await dev.goto(url(URLS.devVeilPage, T), { waitUntil: "domcontentloaded" });
  await step(take, "Harbor Schedule tab", () => click(dev, tx("tx.nav.schedule"), 60000));
  // The picker starts on its first entry (a removed partner or the guided demo's loopback): choose Northwind, unfilmed.
  await step(take, "Harbor picks Northwind", () => choosePartner(dev, T.northwindOnDev));
  await hold(take, 1);
  mark(take, "S09", "start");
  await hold(take, 1);
  await step(take, "issue key", () => typeInto(dev, tx("tx.bound.issue"), T.requestKey, take));
  await step(take, "milestone", () => typeInto(dev, tx("tx.bound.milestone"), T.milestone, take));
  await step(take, "ask for a verified date", () => click(dev, tx("tx.bound.request")));
  await step(take, "request sent", () => waitText(dev, tx("tx.bound.requested"), 30000));
  await hold(take, 1.5);
  mark(take, "S09", "end");

  await front(take, "partner");
  await step(take, "Northwind Schedule tab", () => click(partner, tx("tx.nav.schedule"), 60000));
  await step(take, "Northwind picks Harbor", () => choosePartner(partner, T.harborOnPartner));
  await center(partner, (fr) => fr.locator('section[aria-labelledby="sch-send-h"]'), "start");
  mark(take, "S10", "start");
  await hold(take, 1);
  // The supplier card's own milestone box (the "Ask for a date" card above has one with the same label).
  await step(take, "supplier milestone", async () => {
    const box = await find(partner, (fr) => fr.locator('section[aria-labelledby="sch-send-h"] input[type=text]'), 10000);
    if (!box) return false;
    if ((await box.inputValue()) === "") await box.pressSequentially(T.milestone, { delay: 40 });
    return true;
  });
  await step(take, "Prepare and send", () => click(partner, tx("tx.bound.start")));
  await step(take, "sent", () => waitText(partner, tx("tx.bound.sent.value", { b: FACTS.boundBefore }), 240000));
  console.log(`[date] T_send (Sent: within ${FACTS.boundBefore} working days. on screen): ${new Date().toISOString()}`);
  await hold(take, 2);
  mark(take, "S10", "end");

  mark(take, "S11", "start");
  await front(take, "dev");
  await step(take, "verified at Harbor", () => waitText(dev, tx("tx.bound.verified", { b: FACTS.boundBefore }), 120000));
  await center(dev, (fr) => fr.getByText(tx("tx.bound.verified", { b: FACTS.boundBefore })));
  await hold(take, 3.5);
  await still(take, "dev", "P03");
  await dev.goto(`https://${T.devSite}/browse/${encodeURIComponent(T.requestKey)}`, { waitUntil: "domcontentloaded" });
  const comment = await find(dev, (fr) => fr.getByText(tx("tx.bound.comment.staffed")), 60000);
  await step(take, "Veil comment", async () => { if (!comment) return false; await comment.scrollIntoViewIfNeeded(); return true; });
  await hold(take, 4);
  mark(take, "S11", "end");
  // S11G (used only when S19 is not captured): the same comment held longer, under the Teamwork Graph fallback line.
  mark(take, "S11G", "start");
  // New frames, not a replay of S11: read on down the comment to the staffing lines and the setup line.
  await dev.mouse.move(960, 600);
  await dev.mouse.wheel(0, 140);
  await hold(take, 3.5);
  await dev.mouse.wheel(0, 140);
  await hold(take, 4);
  mark(take, "S11G", "end");
});
