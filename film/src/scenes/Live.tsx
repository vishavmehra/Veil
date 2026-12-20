// Live footage from the two real sites: one framed clip, or two clips side by side on one clock with the boundary between
// them (the data owner always on the left, as in the Inspector). Until Phase 2 records them, each slot is a labelled
// placeholder that names what the clip must show (plan/shots.json).
import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { C, F } from "../theme";
import { Boundary, Chips, inOut, LiveSlot, LowerThird, Mono, Pill, prog, Sans } from "../kit";
import { linesOf, wordAt, type Shot, type SlotInfo } from "../plan";

type P = { shot: Shot };
const dur = (s: Shot) => s.to - s.from;

export const FRAME = { x: 200, y: 96, w: 1520, h: 855 };

export const LiveShot: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  return (
    <AbsoluteFill>
      <LiveSlot info={shot.slotInfo} x={FRAME.x} y={FRAME.y} w={FRAME.w} h={FRAME.h} dur={d} />
      {shot.label && <LowerThird label={shot.label} x={FRAME.x} o={inOut(f, 4, d, 8)} />}
      <Chips chips={shot.chips} x={1920 - FRAME.x - FRAME.w} y={36} o={inOut(f, 8, d, 8)} />
      {shot.overlay === "Tally" && <Tally shot={shot} />}
      {shot.overlay === "Net" && <Net shot={shot} />}
    </AbsoluteFill>
  );
};

export const SplitShot: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const w = 920, h = 518, y = 214;
  const [l, r] = shot.labels ?? [];
  const lab = (label: typeof l, x: number) => label && (
    <div style={{ position: "absolute", left: x, top: y - 70, width: w, opacity: inOut(f, 4, d, 8) }}>
      <Mono size={16} color={C.paper} style={{ textTransform: "none", letterSpacing: "0.03em" }}>{label.site}</Mono>
      <div style={{ marginTop: 4, display: "flex", gap: 14, alignItems: "baseline" }}><Sans size={24} weight={500}>{label.who}</Sans><Sans size={22} color={C.mute}>{label.where}</Sans></div>
    </div>
  );
  return (
    <AbsoluteFill>
      <Boundary x={960} top={y - 20} bottom={y + h + 20} labels={false} o={inOut(f, 0, d, 8)} />
      <LiveSlot info={shot.leftInfo as SlotInfo} x={20} y={y} w={w} h={h} dur={d} compact />
      <LiveSlot info={shot.rightInfo as SlotInfo} x={980} y={y} w={w} h={h} dur={d} compact />
      {lab(l, 20)}
      {lab(r, 980)}
      <Chips chips={shot.chips} x={20} y={36} o={inOut(f, 8, d, 8)} />
    </AbsoluteFill>
  );
};

// S14: "Ranges. Yes or no. Fingerprints. Verified dates. No file, no tasks." — a tally of what crossed, word by word.
export const Tally: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const lines = linesOf(shot.id).filter((l) => l.id.startsWith("N28"));
  if (!lines.length) return null;
  const end = lines[0].to - shot.from + 70;
  const items = [
    { t: "Ranges", w: "Ranges", k: "crossed" as const },
    { t: "Yes or no", w: "Yes", k: "crossed" as const },
    { t: "Fingerprints", w: "Fingerprints", k: "crossed" as const },
    { t: lines[0].text.includes("Verified dates") ? "Verified dates" : lines[0].text.includes("Two dates") ? "Two dates" : "A date", w: "dates", k: "crossed" as const },
    { t: "No file", w: "file", k: "refused" as const },
    { t: "No tasks", w: "tasks", k: "refused" as const },
  ];
  const fallback = (i: number) => lines[0].from - shot.from + i * 14;
  const at = items.map((it, i) => (it.w === "dates" && !lines[0].text.includes("dates") ? wordAt(shot, "date", fallback(i)) : wordAt(shot, it.w, fallback(i))));
  const o = inOut(f, at[0] - 6, end, 10);
  return (
    <div style={{ position: "absolute", right: 120, top: 560, width: 520, padding: "24px 28px", background: "rgba(12,14,17,0.92)", border: `1px solid ${C.rule}`, borderRadius: 6, opacity: o }}>
      <Mono size={15}>What crossed with Northwind</Mono>
      <div style={{ marginTop: 18, display: "flex", flexWrap: "wrap", gap: 12 }}>
        {items.map((it, i) => <span key={it.t} style={{ opacity: prog(f, at[i] - 2, 8) }}><Pill kind={it.k} text={it.t} size={19} /></span>)}
      </div>
    </div>
  );
};

// S02 (only when plan/live.json NET is true): what the page sent while the file was read, from the capture's own network log.
export const Net: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const net = (shot.slotInfo as SlotInfo & { net?: { requests: number; maxBody: number; fileBytes: number } } | undefined)?.net;
  if (!net) return null;
  const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  return (
    <div style={{ position: "absolute", right: 120, top: 760, padding: "16px 22px", background: "rgba(12,14,17,0.92)", border: `1px solid ${C.rule}`, borderRadius: 6, opacity: inOut(f, 120, shot.to - shot.from, 10) }}>
      <Mono size={14}>Network, while the file was read</Mono>
      <div style={{ marginTop: 8, fontFamily: F.sans, fontSize: 24, color: C.paper }}>{net.requests} requests · largest body {kb(net.maxBody)} · the file {kb(net.fileBytes)}</div>
    </div>
  );
};
