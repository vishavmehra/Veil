// The six technical inserts (2 to 12 s each). Each shows one mechanism, correctly, in the film's own system: the boundary
// line, labels as words with a colour, mono for anything that is real code or a real string. Every number comes from
// plan/facts.json; every claim stays inside design-doc §9.5, §9.6, §11.4, §12.5 (see plan/judging.md, honesty gate).
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, EASE, F } from "../theme";
import { Boundary, Chips, inOut, Mono, Pill, prog, Sans, Serif, Sfx } from "../kit";
import { FACT, fill, FLAGS, linesOf, wordAt, type Shot } from "../plan";

type P = { shot: Shot };
const dur = (s: Shot) => s.to - s.from;
const code = (size = 22, color: string = C.paper): React.CSSProperties => ({ fontFamily: F.mono, fontSize: size, color, whiteSpace: "pre" });
const Fine: React.FC<{ children: React.ReactNode; o?: number; color?: string }> = ({ children, o = 1, color = C.mute }) => (
  <div style={{ opacity: o, fontFamily: F.sans, fontSize: 27, color, lineHeight: 1.35 }}>{children}</div>
);

// I1 — "Veil labels what it finds: Public, Secret or Sealed. Sealed values, like email addresses, are never used in any answer."
export const Labels: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const cols = [
    { k: "public" as const, at: wordAt(shot, "Public", 20), fields: ["status", "path", "kind", "time"], rule: "Free to ask about" },
    { k: "secret" as const, at: wordAt(shot, "Secret", 34), fields: ["cookie", "authorization", "set-cookie"], rule: "Three narrow answer shapes, charged in bits" },
    { k: "sealed" as const, at: wordAt(shot, "Sealed", 48), fields: ["query(\"email\")", "x-user"], rule: "Never used in any answer" },
  ];
  const never = wordAt(shot, "never", Math.round(d * 0.75));
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 170 }}><Mono size={18}>What the browser found in trace.har · labels come from the schema har/1</Mono></div>
      {cols.map((c, i) => {
        const p = prog(f, c.at - 3, 12);
        const color = { public: C.public, secret: C.secret, sealed: C.sealed }[c.k];
        return (
          <div key={c.k} style={{ position: "absolute", left: 200 + i * 520, top: 260, width: 470, opacity: 0.12 + 0.88 * p }}>
            <Pill kind={c.k} size={22} />
            <div style={{ marginTop: 30, display: "flex", flexDirection: "column", gap: 14 }}>
              {c.fields.map((x) => <span key={x} style={code(26, color)}>{x}</span>)}
            </div>
            <div style={{ marginTop: 34, height: 1, background: C.rule }} />
            <div style={{ marginTop: 18, opacity: c.k === "sealed" ? prog(f, never - 3, 10) : 1 }}><Sans size={28} color={C.paper}>{c.rule}</Sans></div>
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 200, top: 780 }}>
        <Fine o={prog(f, 30, 14)}>{FACT.records} records · {FACT.secretValues} Secret values · {FACT.sealedValues} Sealed values, counted in Daniel's browser. Detection can miss things; protection depends on the labels.</Fine>
      </div>
    </AbsoluteFill>
  );
};

// I2 — the gate. "Each question is typed. Before the file is touched, a checker reads only the wording, and decides whether
// the answer may leave, and what it costs. Count by a secret, and the count is secret too."
const PROBES = [
  { q: 'from requests where status == 401\n  return count() in buckets [0, 1, 5, 20]', k: "public" as const, cost: "0 bits", v: "may leave" },
  { q: 'from requests where header("cookie") == "…"\n  return count() in buckets [0, 1, 5, 20]', k: "secret" as const, cost: "2 bits", v: "may leave, charged" },
  { q: 'from requests where query("email") == "ana@harbor.example"\n  return exists() as bool', k: "sealed" as const, cost: "0 bits", v: "refused" },
];
export const Gate: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const wording = wordAt(shot, "wording", Math.round(d * 0.3));
  const leave = wordAt(shot, "leave", Math.round(d * 0.45));
  const secret = wordAt(shot, "secret", Math.round(d * 0.78), 0);
  const step = Math.max(14, Math.round((leave + 20 - wording) / 3));
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 150, display: "flex", gap: 40, alignItems: "baseline" }}>
        <Mono size={18}>Three kinds of question · checked from the text alone</Mono>
        <span style={{ opacity: prog(f, 6, 10) }}><Mono size={16} color={C.dim}>trace.har: not read yet</Mono></span>
      </div>
      {PROBES.map((p, i) => {
        const a = wording + i * step;
        const scan = prog(f, a, 16, EASE.inOut);
        const verdict = prog(f, a + 16, 10);
        const top = 230 + i * 190;
        const color = { public: C.public, secret: C.secret, sealed: C.sealed }[p.k];
        return (
          <div key={i} style={{ position: "absolute", left: 200, top, width: 1520, height: 150, opacity: prog(f, 4 + i * 4, 10) }}>
            <div style={{ position: "absolute", left: 0, top: 0, width: 1000, height: 120, border: `1px solid ${C.rule}`, background: C.ink2, borderRadius: 4, padding: "18px 24px", overflow: "hidden" }}>
              <span style={code(25)}>{p.q}</span>
              <div style={{ position: "absolute", top: 0, bottom: 0, left: 24 + scan * 950, width: 2, background: C.paper, opacity: scan > 0 && scan < 1 ? 0.6 : 0 }} />
            </div>
            <div style={{ position: "absolute", left: 1050, top: 18, display: "flex", gap: 18, alignItems: "center", opacity: verdict }}>
              <Pill kind={p.k} size={20} />
              <span style={code(24, color)}>{p.cost}</span>
              <Sans size={26} color={p.k === "sealed" ? C.sealed : C.paper}>{p.v}</Sans>
            </div>
            {p.k === "secret" && (
              <div style={{ position: "absolute", left: 1050, top: 76, opacity: prog(f, secret - 2, 10) }}>
                <Sans size={24} color={C.secret}>Filter on a Secret, and the count is Secret.</Sans>
              </div>
            )}
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 200, top: 830, width: 1520 }}>
        <Fine o={prog(f, secret + 20, 14)}>Property-tested: files that differ only in Secret or Sealed values give the same free answers.</Fine>
      </div>
    </AbsoluteFill>
  );
};

// I3 — the ledger. "Twenty questions, with a meter. The price is set by the question, not the answer, and it is never refunded."
export const Ledger: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const budget = Number(FACT.budgetBits);
  const meter = wordAt(shot, "meter", 30);
  const question = wordAt(shot, "question", Math.round(d * 0.4));
  const refunded = wordAt(shot, "refunded", Math.round(d * 0.75));
  const cell = 74;
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 190 }}><Mono size={18}>Harbor's budget for Northwind · this ticket · in bits</Mono></div>
      <div style={{ position: "absolute", left: 200, top: 240, display: "flex", gap: 8 }}>
        {Array.from({ length: budget }, (_, i) => {
          const on = i === 0 ? prog(f, meter + 6, 10) : 0;
          return <div key={i} style={{ width: cell, height: 90, borderRadius: 3, border: `1.5px solid ${on > 0.5 ? C.secret : C.rule}`, background: on > 0.5 ? "rgba(227,166,59,0.22)" : "transparent", opacity: prog(f, i, 8) }} />;
        })}
      </div>
      <div style={{ position: "absolute", left: 200, top: 350, opacity: prog(f, meter + 10, 10) }}>
        <span style={code(22, C.secret)}>same(first.header("cookie"), last.header("cookie")) as bool</span>
        <span style={{ ...code(22, C.mute), marginLeft: 18 }}>1 bit · {budget - 1} left</span>
      </div>
      <div style={{ position: "absolute", left: 200, top: 470, display: "flex", gap: 120, opacity: prog(f, question - 3, 12) }}>
        <div>
          <Mono size={16}>Charged before the answer exists</Mono>
          <div style={{ marginTop: 18, display: "flex", gap: 24, alignItems: "center" }}>
            <Sans size={34}>Yes</Sans><Sans size={34} color={C.mute}>or</Sans><Sans size={34}>No</Sans>
            <span style={code(28, C.secret)}>→ 1 bit</span>
          </div>
        </div>
        <div style={{ opacity: prog(f, refunded - 6, 12) }}>
          <Mono size={16}>Declined or failed</Mono>
          <div style={{ marginTop: 18 }}><Sans size={34}>shown as withheld · still charged</Sans></div>
        </div>
      </div>
      <div style={{ position: "absolute", left: 200, top: 700, width: 1520 }}>
        <Fine o={prog(f, refunded + 4, 14)}>After {budget} bits of answers, guessing a 128-bit token is still at least as hard as guessing a 112-bit one. A 4-digit code would be found, so short or guessable values are protected only when Sealed.</Fine>
      </div>
    </AbsoluteFill>
  );
};

// I4 — "And any language model helping the agent receives only the ticket, the question list and typed answers. Never the file."
export const Model: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const items = [
    { t: "ticket text", at: wordAt(shot, "ticket", 30) },
    { t: "question list", at: wordAt(shot, "list", 44) },
    { t: "typed answers", at: wordAt(shot, "answers", 58) },
  ];
  const never = wordAt(shot, "never", Math.round(d * 0.8));
  const bounce = prog(f, never - 10, 14, EASE.inOut);
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <Boundary draw={prog(f, 0, 14, EASE.inOut)} top={210} bottom={800} />
      <div style={{ position: "absolute", left: 300, top: 420, width: 420, border: `1px solid ${C.rule}`, background: C.ink2, borderRadius: 6, padding: 24 }}>
        <Mono size={16}>trace.har · Harbor's browser</Mono>
        {[0, 1, 2].map((i) => <div key={i} style={{ marginTop: 16, height: 6, width: 330 - i * 50, background: C.rule, borderRadius: 3 }} />)}
      </div>
      <div style={{ position: "absolute", left: interpolate(bounce, [0, 0.5, 1], [740, 900, 760]), top: 450, opacity: prog(f, never - 12, 6) * (1 - prog(f, never + 26, 10)) }}>
        <Pill kind="refused" text="file content · never" size={18} />
      </div>
      <div style={{ position: "absolute", left: 1240, top: 300, width: 520, height: 420, border: `1px solid ${C.rule}`, borderRadius: 6, padding: 26 }}>
        <Mono size={16}>Language model · optional</Mono>
        <div style={{ marginTop: 34, display: "flex", flexDirection: "column", gap: 20 }}>
          {items.map((it) => (
            <div key={it.t} style={{ opacity: prog(f, it.at - 3, 10), transform: `translateX(${interpolate(prog(f, it.at - 3, 14), [0, 1], [-60, 0])}px)` }}>
              <span style={{ fontFamily: F.mono, fontSize: 24, color: C.crossed, border: `1.5px solid ${C.crossed}`, padding: "8px 14px", borderRadius: 3 }}>{it.t}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ position: "absolute", left: 1240, top: 750, width: 560 }}>
        <span style={{ ...code(22, C.mute), opacity: prog(f, 20, 12) }}>{"type GatedHistory = readonly GatedAnswer[]"}</span>
      </div>
      <div style={{ position: "absolute", left: 200, top: 860, width: 1520 }}>
        <Fine o={prog(f, never + 6, 12)}>{FLAGS.S08 || FLAGS.S18
          ? "The Diagnose panel in this film uses no model. Through Rovo or MCP, Veil's tools return questions and typed answers, never file content."
          : "When an outside model is used, ticket text and answers are sent to it. In this film no model is in use."}</Fine>
      </div>
    </AbsoluteFill>
  );
};

const STEP_WORD: Record<number, string> = { 3: "three", 5: "five", 7: "seven", 10: "ten", 14: "fourteen", 21: "twenty-one", 28: "twenty-eight" };

// I5 — "Harbor's site verifies it, and learns a step on a fixed ladder, fourteen working days, and a signed fingerprint of
// Northwind's history. Not the tasks, not the estimates, not the names."
export const Proof: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const ladder = String(FACT.ladder).split(" ");
  const ten = wordAt(shot, STEP_WORD[Number(FACT.boundBefore)] ?? "ten", Math.round(d * 0.3));
  const finger = wordAt(shot, "fingerprint", Math.round(d * 0.5));
  const nots = [wordAt(shot, "tasks", Math.round(d * 0.65)), wordAt(shot, "estimates", Math.round(d * 0.75)), wordAt(shot, "names", Math.round(d * 0.85))];
  const verifies = wordAt(shot, "verifies", 12);
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <Boundary draw={prog(f, 0, 14, EASE.inOut)} top={200} bottom={700} />
      <div style={{ position: "absolute", left: 220, top: 240, width: 640 }}>
        <Mono size={16}>Northwind's browser · stays here</Mono>
        {["tasks", "estimates", "names"].map((w, i) => (
          <div key={w} style={{ marginTop: 26, display: "flex", alignItems: "center", gap: 20 }}>
            <div style={{ width: 300 - i * 40, height: 14, background: C.rule, borderRadius: 3 }} />
            <span style={{ opacity: prog(f, nots[i] - 3, 8) }}><Sans size={28} color={C.mute}>not the {w}</Sans></span>
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", left: 1020, top: 240, width: 760 }}>
        <Mono size={16} color={C.crossed}>What Harbor's site learns · after it verifies</Mono>
        <div style={{ marginTop: 30, display: "flex", gap: 14, opacity: prog(f, verifies, 12) }}>
          {ladder.map((x) => {
            const hit = x === String(FACT.boundBefore);
            const p = hit ? prog(f, ten - 2, 10) : 0;
            return <div key={x} style={{ width: 62, height: 62, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 3,
              border: `1.5px solid ${p > 0.5 ? C.crossed : C.rule}`, fontFamily: F.mono, fontSize: 24, color: p > 0.5 ? C.crossed : C.dim }}>{x}</div>;
          })}
        </div>
        <div style={{ marginTop: 18, opacity: prog(f, ten + 4, 10) }}><Sans size={30}>within {FACT.boundBefore} working days</Sans></div>
        <div style={{ marginTop: 26, opacity: prog(f, finger - 3, 10), display: "flex", gap: 16, alignItems: "center" }}>
          <span style={code(22, C.crossed)}>signed head</span><Sans size={26} color={C.paper}>the size and fingerprint of Northwind's history, signed</Sans>
        </div>
      </div>
      <div style={{ position: "absolute", left: 200, top: 720, width: 1520, display: "flex", flexDirection: "column", gap: 8 }}>
        <Fine o={prog(f, 24, 14)}>Groth16 over a Circom 2 circuit of {FACT.constraints64} constraints that counts assigned people. Development setup, not production-secure.</Fine>
        <Fine o={prog(f, 40, 14)}>Proving in Northwind's browser: {FACT.provingCold} the first time, {FACT.provingWarm} once its files are cached (measured {FACT.provingDate}).</Fine>
        <Fine o={prog(f, finger + 10, 14)}>The one-file verifier, veil-verifier.html, checks the signature, the history entry, the step and the proof, offline.</Fine>
      </div>
      <Sfx at={ten} name="stamp" vol={0.4} />
    </AbsoluteFill>
  );
};

// I6 — "Every step rests on an append-only log of work events, with signed fingerprints. A partner who has received one
// can detect a later rewrite of that history."
const EVENTS = ["NWF-2 created", "estimate 3d", "blocks NWF-9", "NWF-5 done", "estimate 2d", "blocks NWF-2", "NWF-7 created", "plan for NWF-9"];
export const Log: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const stepW = wordAt(shot, "step", 12);
  const signed = wordAt(shot, "signed", Math.round(d * 0.4));
  const partner = wordAt(shot, "partner", Math.round(d * 0.55));
  const change = wordAt(shot, "rewrite", Math.round(d * 0.8));
  const bad = prog(f, change - 4, 8) > 0.5;
  const planLit = prog(f, stepW, 10) > 0.5;
  const leafW = 140, gapX = 12, x0 = 200, yLeaf = 600, rowH = 100, nodeH = 46;
  // Centre x of node i on level l (0 = leaves, 3 = root); the changed leaf is index 3, so its path is 3 -> 1 -> 0 -> root.
  const cx = (l: number, i: number): number => (l === 0 ? x0 + i * (leafW + gapX) + leafW / 2 : (cx(l - 1, 2 * i) + cx(l - 1, 2 * i + 1)) / 2);
  const onPath = (l: number, i: number) => bad && i === 3 >> l;
  const appear = (l: number, i: number) => prog(f, 4 + l * 12 + i * 2, 8);
  const nodes: React.ReactNode[] = [];
  const edges: React.ReactNode[] = [];
  for (let l = 0; l <= 3; l++) {
    const count = 8 >> l;
    for (let i = 0; i < count; i++) {
      const w = l === 3 ? 230 : leafW;
      const y = yLeaf - l * rowH;
      const txt = l === 0 ? (onPath(0, i) ? "edited in place" : EVENTS[i]) : l === 3 ? (bad ? "root changed" : "root") : onPath(l, i) ? "changed" : "hash";
      const plan = l === 0 && i === 7 && planLit;
      nodes.push(
        <div key={`n${l}-${i}`} style={{ position: "absolute", left: cx(l, i) - w / 2, top: y, width: w, height: nodeH, borderRadius: 3, opacity: appear(l, i),
          border: `1.5px solid ${onPath(l, i) ? C.sealed : plan ? C.crossed : l === 3 ? C.paper : C.rule}`, background: C.ink, display: "flex", alignItems: "center", justifyContent: "center",
          fontFamily: F.mono, fontSize: txt.length > 14 ? 13.5 : 15, color: onPath(l, i) ? C.sealed : plan ? C.crossed : l === 0 ? C.paper : C.mute }}>{txt}</div>,
      );
      if (l > 0) for (const c of [2 * i, 2 * i + 1]) {
        edges.push(<line key={`e${l}-${c}`} x1={cx(l - 1, c)} y1={y + rowH} x2={cx(l, i)} y2={y + nodeH} stroke={onPath(l - 1, c) ? C.sealed : C.rule} strokeWidth={1.5} opacity={appear(l, i)} />);
      }
    }
  }
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 150 }}><Mono size={18}>Northwind's witness log · append-only · Poseidon Merkle tree</Mono></div>
      <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0 }}>{edges}</svg>
      {nodes}
      <div style={{ position: "absolute", left: 1440, top: 290, width: 380, opacity: prog(f, signed - 3, 10) }}>
        <div style={{ border: `1.5px solid ${C.crossed}`, borderRadius: 4, padding: "16px 20px" }}>
          <span style={code(20, C.crossed)}>head · size 8 · root</span>
          <div style={{ marginTop: 8 }}><Sans size={24}>signed with Northwind's Ed25519 key</Sans></div>
        </div>
        <div style={{ marginTop: 16, opacity: prog(f, partner - 3, 10) }}><Sans size={24} color={C.mute}>pinned by Harbor when it arrived</Sans></div>
        <div style={{ marginTop: 16, opacity: bad ? 1 : 0 }}><Pill kind="refused" text="later rewrite: detected" size={18} /></div>
      </div>
      {FLAGS.ANCHOR && (
        <div style={{ position: "absolute", left: 200, top: 820, width: 1520, opacity: prog(f, signed + 30, 10), display: "flex", gap: 18, alignItems: "baseline" }}>
          <Mono size={17} color={C.mute}>Public timestamp · RFC 3161 · FreeTSA</Mono>
          <Sans size={24} color={C.mute}>this fingerprint existed by then, by the clock of the time-stamp service</Sans>
        </div>
      )}
      <div style={{ position: "absolute", left: 200, top: 700, width: 1520 }}>
        <Fine o={prog(f, change + 8, 14)}>History shows records were not changed afterwards. It cannot show they were accurate. Each partner checks only against the fingerprints it received.</Fine>
      </div>
    </AbsoluteFill>
  );
};

// Fallback cards (R1, M1, G1, D1): when a conditional beat was not captured live, the film shows what the app declares for it,
// row by row as the narration names it, with an honest chip that says it is not shown running. Text from timeline.json `card`.
export const Card: React.FC<P> = ({ shot }) => {
  const f = useCurrentFrame();
  const d = dur(shot);
  const c = shot.card;
  if (!c) throw new Error(`shot ${shot.id} has no card`);
  const lines = linesOf(shot.id);
  const line = lines[0];
  const a = line ? line.from - shot.from : 10;
  const span = line ? line.to - line.from : d - 20;
  const codeAt = c.code ? wordAt(shot, c.code.w ?? "", lines[1] ? lines[1].from - shot.from : a + span) : 0;
  const at = c.rows.map((r, i) => (r.w ? wordAt(shot, r.w, a + Math.round(((i + 0.5) * span) / c.rows.length)) : a + Math.round(((i + 0.5) * span) / c.rows.length)));
  return (
    <AbsoluteFill style={{ opacity: inOut(f, 0, d, 8) }}>
      <div style={{ position: "absolute", left: 200, top: 170 }}><Mono size={18}>{fill(c.kicker)}</Mono></div>
      <div style={{ position: "absolute", left: 200, top: 220, opacity: prog(f, 2, 14) }}><Serif size={88}>{fill(c.title)}</Serif></div>
      <div style={{ position: "absolute", left: 200, top: 400, width: 1520, display: "flex", flexDirection: "column" }}>
        {c.rows.map((r, i) => (
          <div key={r.k} style={{ display: "flex", gap: 40, alignItems: "baseline", padding: "18px 0", borderTop: `1px solid ${C.rule}`, opacity: 0.14 + 0.86 * prog(f, at[i] - 3, 10) }}>
            <div style={{ width: 380, flexShrink: 0 }}><span style={code(24, C.paper)}>{fill(r.k)}</span></div>
            <Sans size={32} color={C.paper}>{fill(r.v)}</Sans>
          </div>
        ))}
      </div>
      {c.code && (
        <div style={{ position: "absolute", left: 200, top: 430 + c.rows.length * 78, width: 1520, opacity: prog(f, codeAt - 3, 12) }}>
          <div style={{ border: `1.5px solid ${C.crossed}`, borderRadius: 4, padding: "18px 24px", background: C.ink2 }}>
            <span style={code(23, C.crossed)}>{c.code.text}</span>
          </div>
          <div style={{ marginTop: 12 }}><Mono size={16}>{c.code.caption}</Mono></div>
        </div>
      )}
      <Chips chips={[fill(c.note)]} x={200} y={170} o={prog(f, 6, 10)} />
    </AbsoluteFill>
  );
};
