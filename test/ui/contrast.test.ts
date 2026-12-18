// Contrast against the real Atlassian Design System tokens, light and dark (task a11y-qa, WCAG 1.4.3 and 1.4.11).
// `static/shared/ui.css` names every colour the product uses as a `--vl-*` variable that is an ADS token with a fallback.
// This reads those declarations, reads the token values the installed `@atlaskit/tokens` ships for each theme, and checks
// the pairs the screens put on top of each other. Change a token in the stylesheet and the pair is measured again.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Rgba = [number, number, number, number];

function parseColor(text: string): Rgba {
  const s = text.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i: number): number => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`cannot read the colour "${text}"`);
}

/** `top` laid over the opaque `base`. */
function over(top: Rgba, base: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => Math.round((top[i] ?? 0) * a + (base[i] ?? 0) * (1 - a))).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

// ---- the stylesheet's own colour variables ----
const css = readFileSync('static/shared/ui.css', 'utf8');
const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
const DECLS = new Map([...root.matchAll(/(--vl-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]));

// ---- the token values each theme ships ----
function tokensOf(theme: 'light' | 'dark'): Map<string, string> {
  const src = readFileSync(`node_modules/@atlaskit/tokens/dist/cjs/artifacts/themes/atlassian-${theme}.js`, 'utf8');
  return new Map([...src.matchAll(/(--ds-[\w-]+):\s*([^;\\\n]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]));
}
const THEMES = { light: tokensOf('light'), dark: tokensOf('dark'), 'outside Jira (fallbacks)': new Map<string, string>() };

/** A `--vl-*` variable, or an ADS token by name, as a colour in `theme`. */
function colorOf(name: string, theme: Map<string, string>): Rgba {
  if (name.startsWith('--ds-')) {
    const v = theme.get(name);
    if (v === undefined) throw new Error(`${name} is not an ADS token in this theme`);
    return parseColor(v);
  }
  const decl = DECLS.get(name);
  if (decl === undefined) throw new Error(`${name} is not declared in :root`);
  const token = /^var\((--ds-[\w-]+),\s*(.+)\)$/.exec(decl);
  if (token === null) return parseColor(decl);
  const value = theme.get(token[1] ?? '');
  if (value !== undefined) return parseColor(value);
  const nested = /^var\((--vl-[\w-]+)\)$/.exec((token[2] ?? '').trim());
  return nested === null ? parseColor(token[2] ?? '') : colorOf(nested[1] ?? '', theme);
}

describe('ui.css colour variables', () => {
  it('names an ADS token that exists in both themes, wherever it names one', () => {
    for (const [name, decl] of DECLS) {
      const token = /^var\((--ds-[\w-]+),/.exec(decl)?.[1];
      if (token === undefined) continue;
      for (const [theme, tokens] of Object.entries(THEMES)) {
        if (theme.startsWith('outside')) continue;
        expect(tokens.has(token), `${name} uses ${token}, which the ${theme} theme does not define`).toBe(true);
      }
    }
  });
});

interface Pair {
  what: string;
  fg: string;
  /** Backgrounds from the bottom up: each is laid over the one before it. */
  bg: string[];
  min: number;
}

// 4.5 for text, 3 for the marks a person needs to see (a bar, a border of a control, a focus ring).
const PAIRS: Pair[] = [
  { what: 'body text on the page', fg: '--vl-text', bg: ['--vl-surface'], min: 4.5 },
  { what: 'body text on a card', fg: '--vl-text', bg: ['--vl-raised'], min: 4.5 },
  { what: 'body text on a question box', fg: '--vl-text', bg: ['--vl-raised', '--vl-sunken'], min: 4.5 },
  { what: 'muted text on the page', fg: '--vl-muted', bg: ['--vl-surface'], min: 4.5 },
  { what: 'muted text on a card', fg: '--vl-muted', bg: ['--vl-raised'], min: 4.5 },
  { what: 'muted text on a question box', fg: '--vl-muted', bg: ['--vl-raised', '--vl-sunken'], min: 4.5 },
  { what: 'muted text on the open row', fg: '--vl-muted', bg: ['--vl-surface', '--vl-selected'], min: 4.5 },
  { what: 'crossed text on the crossed chip', fg: '--vl-accent-text', bg: ['--vl-accent-bg'], min: 4.5 },
  { what: 'crossed text on the page', fg: '--vl-accent-text', bg: ['--vl-surface'], min: 4.5 },
  { what: 'refused text on the refusal box', fg: '--vl-danger-text', bg: ['--vl-surface', '--vl-danger-bg'], min: 4.5 },
  { what: 'refused text on the page', fg: '--vl-danger-text', bg: ['--vl-surface'], min: 4.5 },
  { what: 'refused text on the open row', fg: '--vl-danger-text', bg: ['--vl-surface', '--vl-selected'], min: 4.5 },
  { what: 'link text on the page', fg: '--vl-link', bg: ['--vl-surface'], min: 4.5 },
  { what: 'link text on a card', fg: '--vl-link', bg: ['--vl-raised'], min: 4.5 },
  { what: '"running low" text on a card', fg: '--vl-warn', bg: ['--vl-raised'], min: 4.5 },
  { what: 'meter fill (crossed colour) against its track', fg: '--vl-accent', bg: ['--vl-raised', '--vl-track'], min: 3 },
  { what: 'meter fill (low) against its track', fg: '--vl-warn', bg: ['--vl-raised', '--vl-track'], min: 3 },
  { what: 'meter fill (used up) against its track', fg: '--vl-danger', bg: ['--vl-raised', '--vl-track'], min: 3 },
  { what: 'meter fill against its track, on the page', fg: '--vl-accent', bg: ['--vl-surface', '--vl-track'], min: 3 },
  { what: 'boundary rule and selected-tab bar on the page', fg: '--vl-accent', bg: ['--vl-surface'], min: 3 },
  { what: 'outline of the open row', fg: '--vl-accent', bg: ['--vl-surface', '--vl-selected'], min: 3 },
  { what: 'refused tick on the page', fg: '--vl-danger', bg: ['--vl-surface'], min: 3 },
  { what: 'border of an input on the page', fg: '--vl-input-border', bg: ['--vl-surface'], min: 3 },
  { what: 'border of an input on a card', fg: '--vl-input-border', bg: ['--vl-raised'], min: 3 },
  { what: 'focus ring on the page', fg: '--vl-focus', bg: ['--vl-surface'], min: 3 },
  { what: 'focus ring on a card', fg: '--vl-focus', bg: ['--vl-raised'], min: 3 },
  { what: 'focus ring on the open row', fg: '--vl-focus', bg: ['--vl-surface', '--vl-selected'], min: 3 },
];

describe.each(Object.entries(THEMES))('contrast, %s', (_theme, tokens) => {
  it.each(PAIRS)('$what is at least $min:1', ({ fg, bg, min }) => {
    const back = bg.reduce<Rgba>((below, name) => over(colorOf(name, tokens), below), [255, 255, 255, 1]);
    // The foreground can itself be translucent (a track over a card); it is laid over what it sits on.
    const front = over(colorOf(fg, tokens), back);
    expect(ratio(front, back)).toBeGreaterThanOrEqual(min);
  });
});

describe('the measure itself', () => {
  it('reads known pairs: black on white is 21:1 and #767676 on white is just over 4.5:1', () => {
    expect(ratio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5);
    expect(ratio(parseColor('#767676'), [255, 255, 255, 1])).toBeGreaterThan(4.5);
    expect(ratio(parseColor('#777777'), [255, 255, 255, 1])).toBeLessThan(4.5);
  });

  it('lays a translucent colour over what is under it', () => {
    expect(over(parseColor('rgba(0, 0, 0, 0.5)'), [255, 255, 255, 1])).toEqual([128, 128, 128, 1]);
  });
});
