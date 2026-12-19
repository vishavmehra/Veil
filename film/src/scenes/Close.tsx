// The close: what it is built on, who buys it, and the name.
import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { C, EASE, F } from "../theme";
import { Boundary, inOut, Mono, prog, Sans, Serif, Sfx } from "../kit";
import { FACT, FLAGS, wordAt, type Shot } from "../plan";

type P = { shot: Shot };
const dur = (s: Shot) => s.to - s.from;
const mod = (k: string, what: string, o: number, dim = false) => (
  <div key={k} style={{ display: "flex", gap: 14, alignItems: "baseline", opacity: o }}>
    <span style={{ fontFamily: F.mono, fontSize: 26, color: dim ? C.dim : C.paper }}>{k}</span>
    <Sans size={25} color={C.mute}>{what}</Sans>
  </div>
);

// "One Forge app does all of it: panels in Jira Service Management and Jira, a web trigger between sites, scheduled checks,
// and storage." The bonus modules (the MCP tools, graph:connector) are listed too; one not seen live is dimmed and says so.
export const Forge: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const panels = wordAt(shot, "panels", 24);
  const web = wordAt(shot, "web", Math.round(d * 0.4));
  const trig = wordAt(shot, "scheduled", Math.round(d * 0.55));
  const store = wordAt(shot, "storage", Math.round(d * 0.7));
  const live = (flag: string, what: string) => (FLAGS[flag] ? what : `${what} · not shown live`);
  const site = (x: number, host: string, who: string, rows: React.ReactNode) => (
    <div style={{ position: "absolute", left: x, top: 190, width: 760 }}>
      <Mono size={20} color={C.paper} style={{ textTransform: "none", letterSpacing: "0.03em" }}>{host}</Mono>
      <div style={{ marginTop: 6 }}><Sans size={30} weight={500}>{who}</Sans></div>
      <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 12 }}>{rows}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 112 }}><Mono size={18}>One Forge app, two installs: Harbor on development, Northwind on production · Custom UI</Mono></div>
      <Boundary draw={prog(f, 0, 16, EASE.inOut)} top={190} bottom={640} labels={false} />
      {site(200, "veil-dev.atlassian.net", "Harbor Bank", <>
        {mod("jiraServiceManagement:", "", prog(f, panels - 2, 10))}
        {mod("  portalRequestDetailPanel", "", prog(f, panels - 2, 10))}
        {mod("jira:globalPage", "Veil · Inspector", prog(f, panels + 6, 10))}
        {mod("graph:connector", live("S19", "dates into Teamwork Graph"), prog(f, panels + 14, 10), !FLAGS.S19)}
        {mod("storage", "ledger · log · Inspector rows", prog(f, store - 2, 10))}
      </>)}
      {site(1020, "veil-partner.atlassian.net", "Northwind", <>
        {mod("jira:issuePanel", "Diagnose", prog(f, panels + 4, 10))}
        {mod("trigger", "Jira issue events into the log", prog(f, trig - 10, 10))}
        {mod("scheduledTrigger", "hourly · the daily check", prog(f, trig - 2, 10))}
        {mod("MCP tools", live("S18", "four, for outside AI agents"), prog(f, trig + 6, 10), !FLAGS.S18)}
      </>)}
      <div style={{ position: "absolute", left: 610, top: 670, width: 700, textAlign: "center", opacity: prog(f, web - 2, 10) }}>
        <span style={{ fontFamily: F.mono, fontSize: 26, color: C.crossed, border: `1.5px solid ${C.crossed}`, padding: "10px 16px", borderRadius: 3, background: C.ink }}>webtrigger · signed, encrypted envelopes</span>
      </div>
      <div style={{ position: "absolute", left: 200, top: 760, width: 1520, display: "flex", flexDirection: "column", gap: 10, opacity: prog(f, store + 6, 12) }}>
        <Sans size={25} color={C.mute}>Egress declared at install: partner web triggers · freetsa.org (public timestamps) · model hosts, called only if a key is set · any host (the code uses it for one identity-file request).</Sans>
        <Sans size={25} color={C.mute}>{FACT.tests} and {FACT.circuitTests}, all passing.</Sans>
      </div>
    </AbsoluteFill>
  );
};

// "For vendors selling to banks and hospitals, tickets stuck on 'we can't send that' can finally move. Support diagnoses
// without holding anyone's tokens, and the security lead signs off from one page." / "And as support moves to AI agents, the
// agent can help without ever being handed the data."
export const Impact: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const rows = [
    { k: "Who it's for", v: "Vendors selling to banks and hospitals, whose customers can't send logs", at: wordAt(shot, "vendors", 10) },
    { k: "Why it pays", v: "Tickets stuck on “we can't send that” move, without holding anyone's session tokens", at: wordAt(shot, "tickets", Math.round(d * 0.2)) },
    { k: "For the customer", v: "The security lead signs off from one page", at: wordAt(shot, "security", Math.round(d * 0.5)) },
    { k: "Why now", v: "Support is moving to AI agents. The checklist agent you watched found the cause without being handed the data.", at: wordAt(shot, "agents", Math.round(d * 0.7)) },
  ];
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 120, display: "flex", flexDirection: "column", gap: 34 }}>
        {rows.map((r) => (
          <div key={r.k} style={{ display: "flex", gap: 60, alignItems: "baseline", opacity: prog(f, r.at - 3, 12) }}>
            <div style={{ width: 300 }}><Mono size={18}>{r.k}</Mono></div>
            <div style={{ width: 1160 }}><Serif size={52}>{r.v}</Serif></div>
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", left: 200, top: 690, display: "flex", gap: 60, alignItems: "baseline", opacity: prog(f, rows[3].at + 20, 14) }}>
        <div style={{ width: 300 }}><Mono size={18}>First step</Mono></div>
        <div style={{ width: 1160 }}>
          <Serif size={40}>Install on both sites, pair once, drop in one trace file</Serif>
        </div>
      </div>
      <div style={{ position: "absolute", left: 560, top: 880, opacity: prog(f, d - 46, 14) }}>
        <Serif size={40} italic color={C.mute}>Context, without the data. Confidence, on one page.</Serif>
      </div>
    </AbsoluteFill>
  );
};

export const End: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  return (
    <AbsoluteFill style={{ opacity: Math.min(prog(f, 0, 12), 1 - prog(f, d - 24, 24, EASE.exit)) }}>
      <div style={{ position: "absolute", left: 959, top: 160, width: 2, height: 760 * prog(f, 0, 24, EASE.inOut), background: C.paper, opacity: 0.18 }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 300, textAlign: "center" }}><Serif size={220}>Veil</Serif></div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 560, textAlign: "center", opacity: prog(f, 10, 16) }}>
        <Serif size={60} italic>Answers cross. <span style={{ color: C.mute }}>Data doesn't.</span></Serif>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 690, textAlign: "center", opacity: prog(f, 26, 16) }}>
        <Mono size={19}>Built on Forge · Jira · Jira Service Management{FLAGS.S19 ? " · Teamwork Graph" : ""}{FLAGS.S18 ? " · Atlassian MCP" : ""}</Mono>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 880, textAlign: "center", opacity: prog(f, 40, 16) }}>
        <Sans size={20} color={C.dim}>Harbor Bank and Northwind are fictional. The Atlassian sites and the app are real; the trace file was generated for the demo.</Sans>
      </div>
      <Sfx at={0} name="impact" vol={0.4} />
    </AbsoluteFill>
  );
};
