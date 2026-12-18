// One visual system for the whole film: dark, quiet, exact. It borrows Veil's own rules (design-doc §20): neutral means
// local, one accent means crossed, red means refused, and colour never carries meaning alone (a word always goes with it).
import { Easing } from "remotion";

export const C = {
  ink: "#0C0E11", // background
  ink2: "#13161B", // raised surface
  ink3: "#1B1F26",
  rule: "#2A2F38", // hairlines
  paper: "#EDE9E1", // primary text
  mute: "#8B919B", // secondary text
  dim: "#5A606A",
  crossed: "#7CC8B2", // an answer that crossed the boundary
  secret: "#E3A63B", // Secret: may cross in three narrow shapes, charged in bits
  sealed: "#E5484D", // Sealed and refused: never crosses
  public: "#C9D1DB", // Public: free
};

export const F = {
  serif: "'Instrument Serif', Georgia, serif",
  sans: "'IBM Plex Sans', 'Segoe UI', sans-serif",
  mono: "'IBM Plex Mono', Consolas, monospace",
};

export const EASE = {
  out: Easing.bezier(0.16, 1, 0.3, 1),
  inOut: Easing.bezier(0.65, 0, 0.35, 1),
  exit: Easing.bezier(0.4, 0, 1, 1),
};

export const LABEL: Record<"public" | "secret" | "sealed", { c: string; word: string }> = {
  public: { c: C.public, word: "Public" },
  secret: { c: C.secret, word: "Secret" },
  sealed: { c: C.sealed, word: "Sealed" },
};
