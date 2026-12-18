// static/vite.base.ts tells the bundler that the modules of packages/core have no side effects (core is pure: P-8), so a
// module that nothing on screen reads is not carried into the first download. The rule must cover core's own files and
// nothing else: a stylesheet, a vendor package, the crypto package or the UI's own modules may do something when loaded.
import { describe, expect, it } from 'vitest';
import { bundleConfig } from '../../static/vite.base';

interface Rule {
  test: RegExp;
  sideEffects: boolean;
}

function rules(name: 'panel' | 'portal' | 'veil'): Rule[] {
  const option = bundleConfig(name).build?.rolldownOptions?.treeshake;
  const found = typeof option === 'object' ? option.moduleSideEffects : undefined;
  if (!Array.isArray(found)) throw new Error('the build config has no moduleSideEffects rules');
  return found as Rule[];
}

describe('the bundle recipe, side-effect rule for packages/core', () => {
  for (const name of ['panel', 'portal', 'veil'] as const) {
    it(`marks core's source files side-effect-free and nothing else, in ${name}`, () => {
      const [rule, ...rest] = rules(name);
      expect(rest).toEqual([]);
      expect(rule?.sideEffects).toBe(false);
      const covered = (id: string): boolean => rule?.test.test(id) === true;
      expect(covered('D:\\Development\\AI ML\\Veil\\packages\\core\\src\\agent\\english-words.ts')).toBe(true);
      expect(covered('/work/Veil/packages/core/src/index.ts')).toBe(true);
      expect(covered('/work/Veil/packages/crypto/src/index.ts')).toBe(false);
      expect(covered('/work/Veil/packages/parsers/src/index.ts')).toBe(false);
      expect(covered('/work/Veil/static/shared/asker-view.ts')).toBe(false);
      expect(covered('/work/Veil/static/shared/ui.css')).toBe(false);
      expect(covered('/work/Veil/node_modules/react-dom/index.js')).toBe(false);
    });
  }
});
