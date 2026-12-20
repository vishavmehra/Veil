// Take G (slots S19A, S19C): a verified date on veil-dev with the Teamwork Graph connector connected, so `publishVerifiedBound`
// writes the object. It uses its own request and milestone (targets.json graphRequestKey, graphMilestone), never the day-2
// pair: requests are keyed by milestone (K.boundReqOut), so asking again for the slip milestone would overwrite it.
//   node capture/take-graph.mjs --state <storage-state.json> [--headless] [--strict] [--resend]
// --resend (2026-12-20): Northwind sends the day-2 milestone's current date again with the normal "Prepare and send", and
// Harbor asks for nothing, so the day-2 request is not touched. The take is saved as "graph-resend".
// Then: forge logs -e development --since 15m, and look for graph.published (plan/CAPTURE.md section 8).
import fs from "node:fs";
import path from "node:path";
import { center, choosePartner, click, FILM, find, front, hold, mark, runTake, step, tx, typeInto, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;

const RESEND = process.argv.includes("--resend");

await runTake(RESEND ? "graph-resend" : "graph", ["dev", "partner"], async (take, T) => {
  const dev = take.page.dev, partner = take.page.partner;
  const key = RESEND ? T.dateRequestKey : T.graphRequestKey, milestone = RESEND ? T.milestone : T.graphMilestone;
  if (RESEND && !key) throw new Error("targets.json needs dateRequestKey (the ticket the day-2 date was asked on)");
  if (!RESEND && (!key || !milestone || milestone === T.milestone)) throw new Error("targets.json needs graphRequestKey and a graphMilestone other than the day-2 milestone");

  await partner.goto(url(URLS.partnerVeilPage, T), { waitUntil: "domcontentloaded" });
  await dev.goto(url(URLS.devVeilPage, T), { waitUntil: "domcontentloaded" });
  await step(take, "Harbor Schedule tab", () => click(dev, tx("tx.nav.schedule"), 60000));
  await step(take, "Harbor picks Northwind", () => choosePartner(dev, T.northwindOnDev));
  if (!RESEND) {
    await step(take, "issue key", () => typeInto(dev, tx("tx.bound.issue"), key, take));
    await step(take, "milestone", () => typeInto(dev, tx("tx.bound.milestone"), milestone, take));
    await step(take, "ask for a verified date", () => click(dev, tx("tx.bound.request")));
    await step(take, "request sent", () => waitText(dev, tx("tx.bound.requested"), 30000));
  }

  await front(take, "partner");
  await step(take, "Northwind Schedule tab", () => click(partner, tx("tx.nav.schedule"), 60000));
  await step(take, "Northwind picks Harbor", () => choosePartner(partner, T.harborOnPartner));
  await center(partner, (fr) => fr.locator('section[aria-labelledby="sch-send-h"]'), "start");
  await step(take, "supplier milestone", async () => {
    const box = await find(partner, (fr) => fr.locator('section[aria-labelledby="sch-send-h"] input[type=text]'), 10000);
    if (!box) return false;
    await box.fill("");
    await box.pressSequentially(milestone, { delay: 40 });
    return true;
  });
  await step(take, "Prepare and send", () => click(partner, tx("tx.bound.start")));
  await step(take, "sent", () => waitText(partner, tx("tx.bound.sent.value"), 240000));
  console.log(`[graph] sent: ${new Date().toISOString()}`);
  await partner.goto("about:blank"); // nothing more to film at Northwind; stop its Veil page reading storage

  await front(take, "dev");
  await step(take, "verified at Harbor", () => waitText(dev, new RegExp(`${key}: Within`), 120000));
  if (RESEND) await hold(take, 25); // the old line already reads "Within"; give Harbor's verify of the new message time to land
  console.log(`[graph] verified at Harbor: ${new Date().toISOString()}`);
  await dev.goto(`https://${T.devSite}/browse/${encodeURIComponent(key)}`, { waitUntil: "domcontentloaded" });
  const comment = await find(dev, (fr) => fr.getByText(tx("tx.bound.comment.staffed")), 60000);
  await step(take, "Veil comment", async () => { if (!comment) return false; await comment.scrollIntoViewIfNeeded(); return true; });
  await hold(take, 1);
  mark(take, "S19C", "start");
  await hold(take, 6);
  mark(take, "S19C", "end");

  await dev.goto(url(URLS.devGraphAdmin, T), { waitUntil: "domcontentloaded" });
  await step(take, "connections page", () => waitText(dev, "Teamwork Graph connectors", 60000));
  await center(dev, (fr) => fr.getByText("Teamwork Graph connectors"), "start");
  await hold(take, 1);
  mark(take, "S19A", "start");
  await hold(take, 6);
  mark(take, "S19A", "end");
});
