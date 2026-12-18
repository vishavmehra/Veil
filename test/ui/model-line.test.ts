// The panel names the provider that was asked and says what is sent to it (design-doc §22: no claim beyond the truth).
import { describe, expect, it } from 'vitest';
import { modelLine } from '../../static/shared/format';

describe('modelLine', () => {
  it('no model: says so, and names no one', () => {
    expect(modelLine('none')).toBe('No model in use. Following the diagnostic checklist.');
  });

  it('a model outside Atlassian: names it and says what it receives and what it does not', () => {
    for (const [provider, name] of [
      ['claude', 'Claude'],
      ['nebius', 'Nebius'],
      ['meta', 'Meta'],
    ] as const) {
      const line = modelLine(provider);
      expect(line).toContain(name);
      expect(line).toContain('outside Atlassian');
      expect(line).toContain('The file is not.');
    }
  });

  it('Rovo is the platform itself: named, without the outside-Atlassian warning', () => {
    expect(modelLine('rovo')).toBe('Model: Rovo');
  });
});
