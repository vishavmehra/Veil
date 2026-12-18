// p0-model-provider. A model that is set up but was not asked is said so, by name, and is not shown as "no model": the
// owner who set a key must be able to tell "not needed for this step" from "no key reached the backend".
import { describe, expect, it } from 'vitest';
import { modelLine } from '../../static/shared/format';

describe('modelLine with a model on standby', () => {
  it('names the model that is set up and says it was not asked', () => {
    for (const [standby, name] of [
      ['claude', 'Claude'],
      ['nebius', 'Nebius'],
      ['meta', 'Meta'],
    ] as const) {
      const line = modelLine('none', standby);
      expect(line).toContain(name);
      expect(line).toContain('No model answered this step');
      expect(line).not.toContain('No model in use');
      // Nothing was sent to it, so the line must not say that ticket text and answers are.
      expect(line).not.toContain('are sent to it');
    }
  });

  it('is the old line when no model is set up', () => {
    expect(modelLine('none')).toBe('No model in use. Following the diagnostic checklist.');
    expect(modelLine('none', undefined)).toBe('No model in use. Following the diagnostic checklist.');
  });

  it('a model that was asked is named as before, whatever else is set up', () => {
    expect(modelLine('claude')).toContain('outside Atlassian');
    expect(modelLine('claude', 'nebius')).toBe(modelLine('claude'));
  });
});
