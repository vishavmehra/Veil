// The whole film: one Sequence per shot from plan/PLAN.json, captions and grain on top, and the soundtrack (the mixed
// track from audio/mix.py when it exists; otherwise the narration lines alone, so a rough cut still plays).
import React from "react";
import { AbsoluteFill, Audio, getStaticFiles, Sequence, staticFile } from "remotion";
import { C } from "./theme";
import { Captions, Grain } from "./kit";
import { LINES, SHOT_LIST, type Shot } from "./plan";
import { Act, Cast, ColdAsk, ColdCross, ColdLog, Title } from "./scenes/Open";
import { Card, Gate, Labels, Ledger, Log, Model, Proof } from "./scenes/Inserts";
import { LiveShot, SplitShot } from "./scenes/Live";
import { End, Forge, Impact } from "./scenes/Close";
import "./fonts";

const COMPS: Record<string, React.FC<{ shot: Shot }>> = { ColdAsk, ColdLog, ColdCross, Title, Cast, Labels, Gate, Ledger, Model, Proof, Log, Card, Forge, Impact, End };
const MIX = "audio/mix/veil-mix.wav";

const ShotView: React.FC<{ shot: Shot }> = ({ shot }) => {
  if (shot.kind === "act") return <Act shot={shot} />;
  if (shot.kind === "live") return <LiveShot shot={shot} />;
  if (shot.kind === "split") return <SplitShot shot={shot} />;
  const Comp = shot.comp ? COMPS[shot.comp] : undefined;
  if (!Comp) throw new Error(`No component for shot ${shot.id} (${shot.comp})`);
  return <Comp shot={shot} />;
};

export const Film: React.FC = () => {
  const mixed = getStaticFiles().some((f) => f.name === MIX);
  return (
    <AbsoluteFill style={{ background: C.ink }}>
      {SHOT_LIST.map((s) => (
        <Sequence key={s.id} name={s.id} from={s.from} durationInFrames={s.to - s.from}>
          <ShotView shot={s} />
        </Sequence>
      ))}
      <Captions />
      <Grain />
      {mixed ? <Audio src={staticFile(MIX)} /> : LINES.map((l) => (
        <Sequence key={l.id} from={l.from} durationInFrames={l.to - l.from + 15} layout="none">
          <Audio src={staticFile(l.file)} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
