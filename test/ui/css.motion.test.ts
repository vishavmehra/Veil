// Motion and forced colours in the shared stylesheet (task a11y-qa, design-doc §21: "the boundary animation respects
// reduced-motion settings"). Anything that moves must sit inside a `prefers-reduced-motion` block, and the boundary
// crossing must have its own reduced version. Read as text: there is no browser in the test run.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('static/shared/ui.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of each `@media <query> { ... }` block whose query matches, and the stylesheet with those blocks removed. */
function blocks(source: string, query: RegExp): { bodies: string[]; rest: string } {
  const bodies: string[] = [];
  let rest = '';
  let i = 0;
  while (i < source.length) {
    const at = source.indexOf('@media', i);
    if (at < 0) break;
    const open = source.indexOf('{', at);
    let depth = 1;
    let j = open + 1;
    while (depth > 0 && j < source.length) {
      depth += source[j] === '{' ? 1 : source[j] === '}' ? -1 : 0;
      j += 1;
    }
    rest += source.slice(i, at);
    if (query.test(source.slice(at, open))) bodies.push(source.slice(open + 1, j - 1));
    else rest += source.slice(at, j);
    i = j;
  }
  return { bodies, rest: rest + source.slice(i) };
}

describe('reduced motion', () => {
  const noPreference = blocks(css, /prefers-reduced-motion:\s*no-preference/);
  const reduce = blocks(noPreference.rest, /prefers-reduced-motion:\s*reduce/);
  const motionOutside = [...reduce.rest.matchAll(/[^{}]*\{[^{}]*\b(?:animation|transition)\s*:[^}]*\}/g)].map((m) => m[0].trim());

  it('keeps every animation and transition inside a prefers-reduced-motion block', () => {
    expect(motionOutside).toEqual([]);
  });

  it('plays the boundary crossing only when motion is welcome, and has a quieter version otherwise', () => {
    expect(noPreference.bodies.join('\n')).toMatch(/\.vl-cross\[data-play='true'\] \.vl-cross-chip\s*\{\s*animation:\s*vl-cross-chip/);
    const quiet = reduce.bodies.join('\n');
    // A fade in place of the slide: nothing moves across the screen.
    expect(quiet).toMatch(/\.vl-cross\[data-play='true'\] \.vl-cross-chip\s*\{\s*animation:\s*vl-fade/);
    expect(quiet).not.toMatch(/translate|vl-cross-chip\s+\d/);
  });

  it('shows the finished state with no animation at all: the chip rests on the crossed side', () => {
    const chip = /\.vl-cross-chip\s*\{([^}]*)\}/.exec(reduce.rest)?.[1] ?? '';
    expect(chip).toContain('grid-area: 2 / 3');
    expect(chip).not.toContain('animation');
  });

  it('repeats nothing but the loading pulse, and that is far slower than three flashes a second (WCAG 2.3.1)', () => {
    const repeating = [...css.matchAll(/animation:[^;]*\binfinite\b[^;]*;/g)].map((m) => m[0]);
    expect(repeating.length).toBeGreaterThan(0);
    for (const declaration of repeating) expect(declaration).toContain('vl-pulse');
    expect(Number(/animation:\s*vl-pulse\s+([\d.]+)s/.exec(css)?.[1] ?? '0')).toBeGreaterThan(0.34);
  });
});

describe('forced colours (Windows high contrast)', () => {
  const forced = blocks(css, /forced-colors:\s*active/).bodies.join('\n');

  it('keeps the meter fill and the boundary line visible, where a background colour would be dropped', () => {
    expect(forced).toMatch(/\.vl-meter-fill\s*\{[^}]*forced-color-adjust:\s*none[^}]*background:\s*Highlight/);
    expect(forced).toMatch(/\.vl-cross-line[^{]*\{[^}]*forced-color-adjust:\s*none/);
    expect(forced).toMatch(/\.vl-meter-bar\s*\{[^}]*border:/);
  });
});

describe('target size (WCAG 2.5.8)', () => {
  it('makes a checkbox at least 24px', () => {
    const box = /input\[type='checkbox'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(Number(/width:\s*(\d+)px/.exec(box)?.[1])).toBeGreaterThanOrEqual(24);
    expect(Number(/height:\s*(\d+)px/.exec(box)?.[1])).toBeGreaterThanOrEqual(24);
  });

  it('gives the text-style buttons a target of at least 24px', () => {
    expect(Number(/\.vl-link\s*\{[^}]*min-height:\s*(\d+)px/.exec(css)?.[1])).toBeGreaterThanOrEqual(24);
  });
});
