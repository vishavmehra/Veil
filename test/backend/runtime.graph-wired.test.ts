// Production wiring of the Teamwork Graph (roadmap P1 item 5): the build hands the app a graph port, and the package it
// is built on loads and validates before it touches the network.
import { describe, expect, it } from 'vitest';
import { graph } from '@forge/teamwork-graph';
import { prodDeps } from '../../src/runtime';

describe('runtime wiring of the Teamwork Graph', () => {
  it('gives every production build a graph port', () => {
    expect(prodDeps().graph).toBeDefined();
  });

  it('uses the real SDK, which refuses an empty request before any network call', async () => {
    await expect(graph.setObjects({ objects: [], connectionId: 'c' })).rejects.toThrow(/objects array cannot be empty/);
  });
});
