// Typed access to plan/PLAN.json (written by audio/plan.py) and plan/shots.json (what each live slot must show).
import PLAN from "../plan/PLAN.json";
import SHOTS from "../plan/shots.json";
import FACTS from "../plan/facts.json";

export const FPS = PLAN.meta.fps;
export const WIDTH = PLAN.meta.width;
export const HEIGHT = PLAN.meta.height;
export const TOTAL = PLAN.meta.totalFrames;
export const FLAGS = PLAN.meta.flags as Record<string, boolean>;
export const FACT = FACTS.values as Record<string, string | number>;

export type Cue = { from: number; to: number; text: string };
export type Line = { id: string; shot: string; from: number; to: number; text: string; file: string; cues: Cue[]; words: { t: string; f: number }[] };
export type SlotInfo = { slot: string; captured: boolean; file: string; in: number; rate: number; crop?: number[] | null; seconds?: number; net?: { requests: number; maxBody: number; fileBytes: number } };
export type Label = { site: string; who: string; where: string };
export type Shot = {
  id: string; kind: string; from: number; to: number; comp?: string; num?: string; title?: string; music: string;
  slot?: string; left?: string; right?: string; slotInfo?: SlotInfo; leftInfo?: SlotInfo; rightInfo?: SlotInfo;
  label?: Label; labels?: Label[]; chips?: string[]; overlay?: string | null; under?: string; card?: CardSpec;
};
/** A fallback card (timeline.json `card`): what the app declares for a beat that was not captured live, and a note saying so. */
export type CardSpec = {
  kicker: string; title: string; rows: { k: string; v: string; w?: string }[]; note: string;
  /** One real source line shown under the rows (from the app's code), lit on the word `w`. */
  code?: { text: string; caption: string; w?: string };
};
/** "{boundBefore}" in a card's text is read from plan/facts.json. */
export const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (FACT[k] === undefined ? m : String(FACT[k])));
export type SlotSpec = { id: string; site: string; title: string; mustShow: string[] };

export const SHOT_LIST: Shot[] = PLAN.shots as Shot[];
export const LINES: Line[] = PLAN.lines as Line[];
export const CUES: Cue[] = LINES.flatMap((l) => l.cues);
export const HITS = PLAN.hits as { kind: string; at: number }[];
export const SLOTS: Record<string, SlotSpec> = Object.fromEntries((SHOTS.shots as SlotSpec[]).map((s) => [s.id, s]));

export const linesOf = (shotId: string) => LINES.filter((l) => l.shot === shotId);
/** Frame (relative to the shot's start) at which word `w` (nth occurrence) is spoken in any line of this shot; fallback if absent. */
export const wordAt = (shot: Shot, w: string, fallback: number, nth = 0) => {
  const norm = (s: string) => s.toLowerCase().replace(/[^\w']/g, "");
  const hits = linesOf(shot.id).flatMap((l) => l.words).filter((x) => norm(x.t) === norm(w));
  return hits[nth] ? hits[nth].f - shot.from : fallback;
};
/** Frame (relative to the shot) where line `id` starts, or fallback when the line is not in this cut. */
export const lineAt = (shot: Shot, id: string, fallback: number) => {
  const l = LINES.find((x) => x.id === id);
  return l ? l.from - shot.from : fallback;
};
