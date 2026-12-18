// The one place the Agent Gate Confluence reader meets the Forge bridge: `requestConfluence` as the signed-in person, GET only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestConfluence = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ requestConfluence }));

import { forgeRequestConfluence } from '../../static/shared/confluence-read';
import { fetchPageSnapshot } from '../../static/shared/confluence-source';

beforeEach(() => {
  requestConfluence.mockReset();
});

describe('forgeRequestConfluence', () => {
  it('passes the path to requestConfluence and nothing else: no method, no body, no headers of ours', async () => {
    requestConfluence.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ results: [], _links: {} }) });
    const got = await fetchPageSnapshot(forgeRequestConfluence, () => Date.UTC(2026, 11, 18), '123456');
    expect(got.read).toBe(0);
    expect(requestConfluence).toHaveBeenCalledTimes(1);
    const args = requestConfluence.mock.calls[0] ?? [];
    expect(args).toHaveLength(1);
    expect(String(args[0])).toMatch(/^\/wiki\/api\/v2\/pages\?/);
    expect(String(args[0])).toContain('space-id=123456');
  });
});
