// The one place the Agent Gate reader meets the Forge bridge: `requestJira` as the signed-in person, GET only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestJira = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ requestJira }));

import { forgeRequestJira } from '../../static/shared/jira-read';
import { fetchIssueSnapshot } from '../../static/shared/jira-source';

beforeEach(() => {
  requestJira.mockReset();
});

describe('forgeRequestJira', () => {
  it('passes the path to requestJira and nothing else: no method, no body, no headers of ours', async () => {
    requestJira.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ issues: [], isLast: true }) });
    const got = await fetchIssueSnapshot(forgeRequestJira, 'ACME-1', () => Date.UTC(2026, 11, 18));
    expect(got.read).toBe(0);
    expect(requestJira).toHaveBeenCalledTimes(1);
    const args = requestJira.mock.calls[0] ?? [];
    expect(args).toHaveLength(1);
    expect(String(args[0])).toMatch(/^\/rest\/api\/3\/search\/jql\?/);
  });
});
