// The cold open and the title: what Veil is, and why anyone needs it, inside twenty seconds.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, EASE, F } from "../theme";
import { Boundary, inOut, LiveSlot, Mono, Pill, prog, Sans, Serif, Sfx } from "../kit";
import { SHOT_LIST, wordAt, type Shot } from "../plan";

type P = { shot: Shot };
const dur = (s: Shot) => s.to - s.from;

// "Every support ticket ends with the same five words: can you attach your logs?" — the five words count up as spoken.
export const ColdAsk: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const words = ["Can", "you", "attach", "your", "logs?"];
  const at = words.map((w, i) => wordAt(shot, w.replace("?", ""), 40 + i * 9, w === "your" ? 0 : 0));
  const o = inOut(f, 0, dur(shot), 8);
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <div style={{ position: "absolute", left: 200, top: 300 }}>
        <Mono size={18}>Support ticket · a reply from the vendor</Mono>
      </div>
      <div style={{ position: "absolute", left: 200, top: 360, display: "flex", gap: 34, alignItems: "flex-end" }}>
        {words.map((w, i) => {
          const p = prog(f, at[i] - 2, 8);
          return (
            <div key={w} style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
              <Serif size={150} color={C.paper} style={{ opacity: 0.16 + 0.84 * p }}>{w}</Serif>
              <div style={{ marginTop: 18, opacity: p }}><Mono size={20} color={C.mute}>{String(i + 1).padStart(2, "0")}</Mono></div>
            </div>
          );
        })}
      </div>
      <div style={{ position: "absolute", left: 200, top: 650, width: 1300 * prog(f, at[4] + 6, 18, EASE.inOut), height: 1, background: C.rule }} />
    </AbsoluteFill>
  );
};

const LOG = [
  { t: "GET   /api/accounts            200    38 ms", tag: null },
  { t: "authorization: Bearer 7f3a9c0d…e41b", tag: { k: "secret" as const, w: "tokens", label: "session token" } },
  { t: "cookie: sid=c0ffee12…9d0a; theme=dark", tag: { k: "secret" as const, w: "cookies", label: "cookie" } },
  { t: "POST  /api/session/refresh     200    41 ms", tag: null },
  { t: "x-user: ana@harbor.example", tag: { k: "sealed" as const, w: "email", label: "email address" } },
  { t: "GET   /api/accounts            401    12 ms", tag: null },
  { t: "set-cookie: sid=91be77aa…03f2; HttpOnly", tag: { k: "secret" as const, w: "cookies", label: "cookie" } },
];

// "Logs carry live session tokens, cookies and email addresses. Attach them, and your vendor's support desk becomes part of your attack surface."
export const ColdLog: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const attach = wordAt(shot, "attach", Math.round(d * 0.5));
  const surface = wordAt(shot, "surface", Math.round(d * 0.85));
  const move = prog(f, attach, 26, EASE.inOut);
  const red = prog(f, surface - 4, 10);
  const o = inOut(f, 0, d, 8);
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <div style={{ position: "absolute", left: interpolate(move, [0, 1], [200, 1080]), top: interpolate(move, [0, 1], [250, 300]),
        transform: `scale(${interpolate(move, [0, 1], [1, 0.72])})`, transformOrigin: "0 0" }}>
        <Mono size={18}>trace.har · from Harbor's browser</Mono>
        <div style={{ marginTop: 18, border: `1px solid ${C.rule}`, background: C.ink2, borderRadius: 6, padding: "22px 28px", width: 860 }}>
          {LOG.map((l, i) => {
            const on = l.tag ? prog(f, wordAt(shot, l.tag.w, 20 + i * 8) - 2, 8) : 0;
            const c = l.tag ? (l.tag.k === "secret" ? C.secret : C.sealed) : C.mute;
            return (
              <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 50 }}>
                <span style={{ fontFamily: F.mono, fontSize: 24, color: l.tag ? interpolate(on, [0, 1], [0, 1]) > 0.5 ? c : C.mute : C.dim, whiteSpace: "pre" }}>{l.t}</span>
                {l.tag && <span style={{ opacity: on }}><Pill kind={l.tag.k} text={l.tag.label} size={15} /></span>}
              </div>
            );
          })}
        </div>
      </div>
      <div style={{ position: "absolute", left: 1040, top: 250, width: 720, height: 560, borderRadius: 6, opacity: prog(f, attach - 10, 12),
        border: `1.5px solid ${interpolate(red, [0, 1], [0, 1]) > 0.5 ? C.sealed : C.rule}` }}>
        <div style={{ position: "absolute", left: 24, top: -40 }}><Mono size={18}>The vendor's support desk</Mono></div>
        <div style={{ position: "absolute", right: 24, bottom: 22, opacity: red }}><Pill kind="refused" text="attack surface + 1" size={18} /></div>
      </div>
    </AbsoluteFill>
  );
};

// "Veil sends the questions to the data instead. Answers cross. Data doesn't."
export const ColdCross: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const q = wordAt(shot, "questions", 10);
  const a = wordAt(shot, "answers", Math.round(d * 0.55));
  const no = wordAt(shot, "doesn't", Math.round(d * 0.8));
  const line = prog(f, 0, 16, EASE.inOut);
  const qx = interpolate(prog(f, q - 4, 26, EASE.inOut), [0, 1], [1500, 560]);
  const ax = interpolate(prog(f, a - 6, 22, EASE.inOut), [0, 1], [560, 1240]);
  const crossed = f > a + 8;
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 6) }}>
      <Boundary draw={line} top={200} bottom={880} />
      <div style={{ position: "absolute", left: 200, top: 430, width: 300, height: 220, border: `1px solid ${C.rule}`, background: C.ink2, borderRadius: 6, padding: 22 }}>
        <Mono size={16}>trace.har</Mono>
        {[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ marginTop: 16, height: 6, width: 220 - i * 26, background: C.rule, borderRadius: 3 }} />)}
        <div style={{ position: "absolute", left: 22, bottom: 16, opacity: prog(f, no - 3, 8) }}><Mono size={15} color={C.paper}>stays here</Mono></div>
      </div>
      <div style={{ position: "absolute", left: qx, top: 310, opacity: prog(f, q - 4, 6) * (1 - prog(f, a - 8, 6)) }}>
        <div style={{ border: `1px solid ${C.rule}`, padding: "10px 16px", borderRadius: 3, background: C.ink }}>
          <Sans size={28}>How many requests failed sign-in?</Sans>
          <div style={{ marginTop: 4, fontFamily: F.mono, fontSize: 18, color: C.mute }}>count() where status == 401</div>
        </div>
      </div>
      <div style={{ position: "absolute", left: ax, top: 520, opacity: prog(f, a - 6, 6) }}>
        <span style={{ fontFamily: F.mono, fontSize: 26, color: crossed ? C.crossed : C.paper, border: `1.5px solid ${crossed ? C.crossed : C.rule}`, padding: "10px 16px", borderRadius: 3, background: C.ink }}>between 5 and 19</span>
      </div>
      <Sfx at={a + 4} name="cross" vol={0.5} />
    </AbsoluteFill>
  );
};

export const Title: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const o = inOut(f, 0, d, 10);
  const rise = (a: number) => ({ opacity: prog(f, a, 16), transform: `translateY(${interpolate(prog(f, a, 22), [0, 1], [14, 0])}px)` });
  const under = SHOT_LIST.find((s) => s.id === shot.under)?.slotInfo;
  return (
    <AbsoluteFill style={{ opacity: o }}>
      {under && <div style={{ opacity: 0.16 }}><LiveSlot info={under} x={200} y={96} w={1520} h={855} dur={d} bare /></div>}
      <div style={{ position: "absolute", left: 959, top: 140, width: 2, height: 800 * prog(f, 0, 24, EASE.inOut), background: C.paper, opacity: 0.18 }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 290, textAlign: "center", ...rise(2) }}>
        <Serif size={260} style={{ letterSpacing: "-0.02em" }}>Veil</Serif>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 590, textAlign: "center", ...rise(12) }}>
        <Serif size={64} italic color={C.paper}>Answers cross. <span style={{ color: C.mute }}>Data doesn't.</span></Serif>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 720, textAlign: "center", ...rise(24) }}>
        <Mono size={20}>A Forge app for Jira and Jira Service Management</Mono>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 790, textAlign: "center", ...rise(30) }}>
        <Sans size={34} color={C.paper} weight={300}>Context across the company boundary. Confidence in what crossed.</Sans>
      </div>
      <Sfx at={0} name="impact" vol={0.55} />
    </AbsoluteFill>
  );
};

export const Act: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 7) }}>
      <div style={{ position: "absolute", left: 200, top: 420, display: "flex", alignItems: "baseline", gap: 44 }}>
        <Serif size={120} italic color={C.mute}>{shot.num}.</Serif>
        <Serif size={120}>{shot.title}</Serif>
      </div>
      <div style={{ position: "absolute", left: 200, top: 590, height: 1, width: 1520 * prog(f, 2, 22, EASE.inOut), background: C.rule }} />
      <Sfx at={0} name="whoosh" vol={0.35} />
    </AbsoluteFill>
  );
};

export const Cast: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const harbor = wordAt(shot, "Harbor", 6);
  const north = wordAt(shot, "Northwind", Math.round(d * 0.3));
  const daniel = wordAt(shot, "Daniel", Math.round(d * 0.6));
  const leave = wordAt(shot, "leave", Math.round(d * 0.85));
  const col = (x: number, a: number, name: string, role: string, site: string, who: string, extra: React.ReactNode, whoAt: number) => (
    <div style={{ position: "absolute", left: x, top: 300, width: 640, opacity: prog(f, a, 12) }}>
      <Mono size={20} color={C.paper}>{name}</Mono>
      <div style={{ marginTop: 10 }}><Serif size={84}>{role}</Serif></div>
      <div style={{ marginTop: 14 }}><Mono size={19} style={{ textTransform: "none", letterSpacing: "0.02em" }}>{site}</Mono></div>
      <div style={{ marginTop: 54, opacity: prog(f, whoAt, 12) }}><Sans size={32}>{who}</Sans></div>
      <div style={{ marginTop: 18 }}>{extra}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <Boundary draw={prog(f, 0, 18, EASE.inOut)} top={250} bottom={850} />
      {col(200, harbor - 3, "Harbor Bank", "the customer", "veil-dev.atlassian.net", "Daniel, security lead",
        <div style={{ opacity: prog(f, leave - 3, 10) }}><Pill kind="sealed" text="trace.har does not leave" size={17} /></div>, daniel - 2)}
      {col(1040, north - 3, "Northwind", "the vendor", "veil-partner.atlassian.net", "Priya, support engineer",
        <div style={{ opacity: prog(f, north + 18, 10) }}><Sans size={26} color={C.mute}>and a diagnostic agent</Sans></div>, north + 10)}
    </AbsoluteFill>
  );
};
