// Take M (slots S18K, S18): an outside AI agent (capture/mcp/mcp-client.mjs, calls in capture/mcp/calls.json) signs in to
// veil-partner through Atlassian's MCP endpoint, checks two questions, sends the free one to the support ticket, and reads
// the typed answer back, while Harbor's customer portal (the trace file loaded again) answers it in the recorded window.
//   node capture/take-mcp.mjs --state <storage-state.json> [--headless] [--strict]
// One send only: it takes one of the site's MCP sends for the hour; a Public count costs 0 bits. The client writes
// capture/mcp/transcript.json (no tokens) and revokes its refresh token at the end.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { center, click, FILM, find, front, hold, mark, runTake, step, tx, url, waitText } from "./lib.mjs";

const URLS = JSON.parse(fs.readFileSync(path.join(FILM, "plan", "shots.json"), "utf8")).urls;
const MCP = path.join(FILM, "capture", "mcp");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = () => { try { return JSON.parse(fs.readFileSync(path.join(MCP, "transcript.json"), "utf8")); } catch { return []; } };

await runTake("mcp", ["dev", "agent"], async (take, T) => {
  const dev = take.page.dev, agent = take.page.agent;
  const har = path.resolve(FILM, T.harFile);

  // Harbor's customer opens the same request and reads the trace file again (it never left the browser, so a new page
  // has to read it again). Not filmed: S02 already showed it.
  await dev.goto(url(URLS.devPortalRequest, T), { waitUntil: "domcontentloaded" });
  await front(take, "dev");
  // The panel's frame has once spun for minutes (2026-12-19 10:55Z) and drawn in 20 s a few minutes later: one reload.
  await step(take, "portal panel drawn", async () => {
    if (await waitText(dev, tx("tx.portal.drop"), 120000)) return true;
    console.log("[mcp] portal panel not drawn after 120 s; reloading once");
    await dev.reload({ waitUntil: "domcontentloaded" });
    return waitText(dev, tx("tx.portal.drop"), 120000);
  });
  await step(take, "choose the sample file", async () => {
    const btn = await find(dev, (fr) => fr.getByRole("button", { name: tx("tx.portal.choose") }), 10000);
    if (!btn) return false;
    const [chooser] = await Promise.all([dev.waitForEvent("filechooser"), btn.click()]);
    await chooser.setFiles(har);
    return true;
  });
  await step(take, "summary line", () => waitText(dev, tx("tx.portal.summary"), 60000));
  if (await find(dev, (fr) => fr.getByRole("button", { name: tx("tx.portal.accept") }), 5000)) await step(take, "allow questions", () => click(dev, tx("tx.portal.accept")));
  await center(dev, (fr) => fr.getByText("Questions", { exact: true }), "start");

  // The outside agent: dynamic client registration, then the consent page in the owner's signed-in browser.
  fs.rmSync(path.join(MCP, "auth-url.txt"), { force: true });
  const client = spawn(process.execPath, [path.join(MCP, "mcp-client.mjs")], { env: { ...process.env, MCP_SCOPE: "ALL" }, stdio: ["ignore", "inherit", "inherit"] });
  const exited = new Promise((r) => client.on("exit", r));
  // A failed step ends the take before Accept; the client, still waiting for its callback, must not outlive it.
  try {
  let authUrl = null;
  for (let i = 0; i < 120 && !authUrl; i += 1) { await sleep(500); if (fs.existsSync(path.join(MCP, "auth-url.txt"))) authUrl = fs.readFileSync(path.join(MCP, "auth-url.txt"), "utf8").trim(); }
  if (!authUrl) throw new Error("the MCP client wrote no auth-url.txt");
  await agent.goto(authUrl, { waitUntil: "domcontentloaded" });
  await front(take, "agent");
  await step(take, "consent page", () => waitText(agent, "requesting access to Veil", 60000));
  // The site picker may come pre-filled with another site (veil-dev did on 2026-12-19): clear it, then choose veil-partner
  // only. If veil-partner is not offered, the step fails and Accept is never pressed.
  const chip = (re) => agent.getByText(re).count();
  await step(take, "site is veil-partner, and only veil-partner", async () => {
    const box = await find(agent, (fr) => fr.getByRole("combobox"), 10000);
    if (!box) return false;
    await box.click();
    for (let i = 0; i < 3 && (await chip(/Veil-dev \|/i)); i += 1) await agent.keyboard.press("Backspace");
    if (!(await chip(/Veil-partner \|/i))) {
      await box.pressSequentially("veil-partner", { delay: 40 });
      const opt = await find(agent, (fr) => fr.getByRole("option", { name: /veil-partner/i }), 8000);
      if (!opt) return false;
      await opt.click();
    }
    await agent.getByText("Name:", { exact: true }).click().catch(() => {});
    await sleep(500);
    return (await chip(/Veil-partner \|/i)) > 0 && (await chip(/Veil-dev \|/i)) === 0;
  });
  mark(take, "S18K", "start", "the consent page of Atlassian's MCP endpoint");
  await hold(take, 6);
  mark(take, "S18K", "end");
  await step(take, "Accept", () => click(agent, "Accept", 10000));
  await step(take, "callback", () => waitText(agent, "Veil MCP check: authorised", 60000));
  await agent.goto("about:blank");

  // Harbor's window, while the agent checks, sends and polls: the question arrives and the customer's browser answers it.
  await front(take, "dev");
  mark(take, "S18", "start", "the agent's question arrives at Harbor and is answered");
  const nudge = setInterval(() => { dev.mouse.move(1300 + Math.random() * 200, 500 + Math.random() * 200).catch(() => {}); }, 3000);
  try {
    for (let i = 0; i < 300; i += 1) {
      const s = steps();
      if (s.some((e) => e.step === "done" || e.step === "callback")) break;
      await sleep(1000);
    }
  } finally { clearInterval(nudge); }
  await hold(take, 3);
  mark(take, "S18", "end");
  await Promise.race([exited, sleep(30000)]);
  const done = steps();
  const send = done.find((e) => e.method === "tools/call" && e.params?.name?.includes("send-probe"));
  const last = done.filter((e) => e.method === "tools/call" && e.params?.name?.includes("list-answers")).at(-1);
  console.log(`[mcp] send: ${send?.at ?? "none"}  ${JSON.stringify(send?.response?.result?.structuredContent ?? send?.response ?? null).slice(0, 200)}`);
  console.log(`[mcp] last list-answers: ${last?.at ?? "none"}  ${JSON.stringify(last?.response?.result?.structuredContent?.answers?.at(-1) ?? null).slice(0, 300)}`);
  if (!done.some((e) => e.step === "done")) throw new Error("the MCP client did not finish; see capture/mcp/transcript.json");
  } finally {
    if (client.exitCode === null) client.kill();
    fs.rmSync(path.join(MCP, "auth-url.txt"), { force: true });
  }
});
