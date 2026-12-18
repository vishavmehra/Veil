// The provider that is always there. With it the planner runs alone, and the guided demo passes (technical-doc §7.4).
import type { ModelProvider } from './types';

export const noneProvider: ModelProvider = {
  name: 'none',
  available: async () => true,
  suggest: async () => ({ probes: [] }),
  draftClaim: async () => ({ probes: [] }),
};
