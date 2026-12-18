// Shared pieces of the film's visual system: type, the boundary line, labels, chips, captions, grain, the live slot
// (a captured clip, or a labelled placeholder until Phase 2 records it), and sound effects.
import React from "react";
import { AbsoluteFill, Audio, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { C, EASE, F } from "./theme";
import { CUES, SLOTS, type Label, type SlotInfo } from "./plan";

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
/** 0..1 eased progress from frame a over d frames. */
export const prog = (f: number, a: number, d: number, ease = EASE.out) => interpolate(f, [a, a + d], [0, 1], { ...clamp, easing: ease });
/** Fade in at a (d frames) and out before end (d frames). */
export const inOut = (f: number, a: number, end: number, d = 10) =>
  Math.min(prog(f, a, d), 1 - prog(f, end - d, d, EASE.exit));

export const Mono: React.FC<{ children: React.ReactNode; size?: number; color?: string; style?: React.CSSProperties }> = ({ children, size = 20, color = C.mute, style }) => (
  <span style={{ fontFamily: F.mono, fontSize: size, color, letterSpacing: "0.08em", textTransform: "uppercase", ...style }}>{children}</span>
);

export const Serif: React.FC<{ children: React.ReactNode; size?: number; color?: string; italic?: boolean; style?: React.CSSProperties }> = ({ children, size = 96, color = C.paper, italic, style }) => (
  <span style={{ fontFamily: F.serif, fontSize: size, color, fontStyle: italic ? "italic" : "normal", lineHeight: 1.02, letterSpacing: "-0.01em", ...style }}>{children}</span>
);

export const Sans: React.FC<{ children: React.ReactNode; size?: number; color?: string; weight?: number; style?: React.CSSProperties }> = ({ children, size = 34, color = C.paper, weight = 400, style }) => (
  <span style={{ fontFamily: F.sans, fontSize: size, color, fontWeight: weight, lineHeight: 1.3, ...style }}>{children}</span>
);

/** A label word with its colour as a hairline pill. Meaning never rests on colour alone: the word is always there. */
export const Pill: React.FC<{ kind: "public" | "secret" | "sealed" | "crossed" | "refused"; text?: string; size?: number; o?: number }> = ({ kind, text, size = 18, o = 1 }) => {
  const c = { public: C.public, secret: C.secret, sealed: C.sealed, crossed: C.crossed, refused: C.sealed }[kind];
  const word = text ?? { public: "Public", secret: "Secret", sealed: "Sealed", crossed: "Crossed", refused: "Refused" }[kind];
  return (
    <span style={{ display: "inline-block", border: `1.5px solid ${c}`, color: c, fontFamily: F.mono, fontSize: size, letterSpacing: "0.08em",
      textTransform: "uppercase", padding: `${size * 0.18}px ${size * 0.55}px`, borderRadius: 3, opacity: o, whiteSpace: "nowrap" }}>{word}</span>
  );
};

/** The film's signature: a thin vertical boundary, Local on the left, Crossed on the right (the Inspector's own rule). */
export const Boundary: React.FC<{ x?: number; draw?: number; labels?: boolean; top?: number; bottom?: number; o?: number }> = ({ x = 960, draw = 1, labels = true, top = 120, bottom = 940, o = 1 }) => (
  <>
    <div style={{ position: "absolute", left: x - 1, top, width: 2, height: (bottom - top) * draw, background: C.paper, opacity: 0.38 * o }} />
    {labels && (
      <>
        <div style={{ position: "absolute", left: x - 260, top: top - 44, width: 240, textAlign: "right", opacity: draw * o }}><Mono size={16}>Local</Mono></div>
        <div style={{ position: "absolute", left: x + 20, top: top - 44, width: 240, opacity: draw * o }}><Mono size={16} color={C.crossed}>Crossed</Mono></div>
      </>
    )}
  </>
);

/** Static film grain (one SVG noise tile) and a soft vignette: texture, not glow. */
export const Grain: React.FC = () => (
  <AbsoluteFill style={{ pointerEvents: "none" }}>
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.42) 100%)" }} />
    <AbsoluteFill style={{ opacity: 0.07, mixBlendMode: "overlay",
      backgroundImage: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.9 0"/></filter><rect width="240" height="240" filter="url(#n)"/></svg>')}")` }} />
  </AbsoluteFill>
);

/** Burned-in narration captions (judges may watch muted). */
export const Captions: React.FC = () => {
  const f = useCurrentFrame();
  const cue = CUES.find((c) => f >= c.from && f < c.to);
  if (!cue) return null;
  const o = Math.min(prog(f, cue.from, 4), 1 - prog(f, cue.to - 4, 4));
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 46, display: "flex", justifyContent: "center", opacity: o }}>
      <div style={{ maxWidth: 1480, textAlign: "center", background: "rgba(8,9,11,0.78)", padding: "10px 22px", borderRadius: 4 }}>
        <Sans size={34} weight={400}>{cue.text}</Sans>
      </div>
    </div>
  );
};

/** Where a live clip comes from: site and company on one line, the surface under it, top left. */
export const LowerThird: React.FC<{ label: Label; x?: number; y?: number; w?: number; o?: number }> = ({ label, x = 200, y = 22, w = 1000, o = 1 }) => (
  <div style={{ position: "absolute", left: x, top: y, width: w, opacity: o, whiteSpace: "nowrap", overflow: "hidden" }}>
    <div style={{ display: "flex", gap: 16, alignItems: "baseline" }}>
      <Mono size={17} color={C.paper} style={{ letterSpacing: "0.04em", textTransform: "none" }}>{label.site}</Mono>
      <Sans size={22} color={C.paper} weight={500}>{label.who}</Sans>
    </div>
    <div style={{ marginTop: 2 }}><Sans size={20} color={C.mute}>{label.where}</Sans></div>
  </div>
);

/** Honest editing chips ("Demo control", "Waits shortened"): top right, always legible. */
export const Chips: React.FC<{ chips?: string[]; o?: number; x?: number; y?: number }> = ({ chips, o = 1, x = 160, y = 40 }) => (
  <div style={{ position: "absolute", right: x, top: y, display: "flex", gap: 10, opacity: o }}>
    {(chips ?? []).map((c) => (
      <span key={c} style={{ fontFamily: F.mono, fontSize: 15, letterSpacing: "0.06em", textTransform: "uppercase", color: C.ink, background: C.paper, padding: "5px 10px", borderRadius: 2 }}>{c}</span>
    ))}
  </div>
);

const hatch = `repeating-linear-gradient(135deg, rgba(237,233,225,0.035) 0 2px, rgba(0,0,0,0) 2px 22px)`;

/** A captured clip in a frame, or until it exists a placeholder naming the slot and what it must show (plan/shots.json). */
export const LiveSlot: React.FC<{ info?: SlotInfo; x: number; y: number; w: number; h: number; dur: number; compact?: boolean; bare?: boolean }> = ({ info, x, y, w, h, dur, compact, bare }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const spec = info ? SLOTS[info.slot] ?? SLOTS[info.slot.replace(/[LR]$/, "")] : undefined;
  const o = inOut(f, 0, dur, 8);
  const box: React.CSSProperties = { position: "absolute", left: x, top: y, width: w, height: h, overflow: "hidden", border: `1px solid ${C.rule}`, borderRadius: 6, background: C.ink2, opacity: o };
  if (info?.captured) {
    const crop = info.crop ?? [0, 0, 1];
    const s = 1 / crop[2];
    return (
      <div style={box}>
        <div style={{ position: "absolute", width: w * s, height: (w * s * 9) / 16, left: -crop[0] * w * s, top: -crop[1] * ((w * s * 9) / 16) }}>
          <OffthreadVideo src={staticFile(info.file)} startFrom={Math.round(info.in * fps)} playbackRate={info.rate} muted style={{ width: "100%", height: "100%" }} />
        </div>
      </div>
    );
  }
  const t = f / fps;
  if (bare) return <div style={{ ...box, backgroundImage: hatch }} />;
  return (
    <div style={{ ...box, backgroundImage: hatch }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: compact ? 34 : 44, borderBottom: `1px solid ${C.rule}`, display: "flex", alignItems: "center", gap: 10, padding: "0 16px" }}>
        {[0, 1, 2].map((i) => <div key={i} style={{ width: 10, height: 10, borderRadius: 5, border: `1px solid ${C.dim}` }} />)}
        <Mono size={compact ? 13 : 15} color={C.dim} style={{ textTransform: "none", letterSpacing: "0.02em", marginLeft: 8 }}>{spec ? `https://${spec.site.split(" ")[0]}.atlassian.net/…` : "live capture"}</Mono>
      </div>
      <div style={{ position: "absolute", left: compact ? 22 : 40, top: compact ? 56 : 84, right: compact ? 22 : 40 }}>
        <Mono size={compact ? 15 : 18} color={C.secret}>Live capture · slot {info?.slot ?? "?"} · Phase 2</Mono>
        <div style={{ marginTop: compact ? 8 : 14 }}><Sans size={compact ? 24 : 34} weight={500}>{spec?.title ?? "Live clip"}</Sans></div>
        <div style={{ marginTop: compact ? 10 : 18, display: "flex", flexDirection: "column", gap: compact ? 4 : 8 }}>
          {(spec?.mustShow ?? []).slice(0, compact ? 3 : 5).map((m) => (
            <Sans key={m} size={compact ? 16 : 21} color={C.mute}>— {m.replace(/\s*\[[^\]]+\]/g, "")}</Sans>
          ))}
        </div>
      </div>
      <div style={{ position: "absolute", right: 16, bottom: 12 }}><Mono size={13} color={C.dim}>{t.toFixed(1)} s</Mono></div>
    </div>
  );
};

/** One sound effect at frame `at` (relative to the enclosing Sequence). Files from audio/sfx.py. */
export const Sfx: React.FC<{ at: number; name: string; vol?: number }> = ({ at, name, vol = 0.5 }) => (
  <Sequence from={Math.max(0, Math.round(at))} durationInFrames={90} layout="none">
    <Audio src={staticFile(`audio/sfx/${name}.wav`)} volume={vol} />
  </Sequence>
);

/** Text that types in, one character every `cps` frames, with a thin caret while typing. */
export const Typed: React.FC<{ text: string; start: number; cps?: number; style?: React.CSSProperties; caret?: boolean }> = ({ text, start, cps = 1.2, style, caret = true }) => {
  const f = useCurrentFrame();
  const n = Math.max(0, Math.min(text.length, Math.floor((f - start) / cps)));
  const typing = n < text.length && f >= start;
  return (
    <span style={{ whiteSpace: "pre", ...style }}>
      {text.slice(0, n)}
      {caret && (typing || (f >= start && Math.floor(f / 15) % 2 === 0)) ? <span style={{ opacity: 0.8 }}>▍</span> : null}
    </span>
  );
};
