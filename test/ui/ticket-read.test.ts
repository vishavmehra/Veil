// The browser-side read of a customer's own ticket: only a real issue key reaches Jira, any failure is "unreadable".
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestJira = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ requestJira }));

import { forgeReadTicket } from '../../static/shared/ticket-read';

const answer = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }) as Response;

beforeEach(() => {
  requestJira.mockReset();
});

describe('forgeReadTicket', () => {
  it('asks for the resolution date of that one issue and nothing else', async () => {
    requestJira.mockResolvedValue(answer(200, { fields: { resolutiondate: null } }));
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'open' });
    expect(requestJira).toHaveBeenCalledTimes(1);
    expect(requestJira).toHaveBeenCalledWith('/rest/api/3/issue/CUST-7?fields=resolutiondate');
  });

  it('returns the resolution time of a resolved issue', async () => {
    requestJira.mockResolvedValue(answer(200, { fields: { resolutiondate: '2026-12-23T09:30:00.000+0000' } }));
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'resolved', at: Date.parse('2026-12-23T09:30:00Z') });
  });

  it('never sends a key that is not an issue key, so it cannot reach another path', async () => {
    for (const key of ['', '../../mypermissions', 'CUST-7?fields=*all', 'CUST-7/comment', 'CUST 7', 'CUST-0', '7', 'CUST-7\n']) {
      expect(await forgeReadTicket(key)).toEqual({ kind: 'unreadable' });
    }
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('is unreadable when Jira refuses, the issue is not there, or the call fails', async () => {
    requestJira.mockResolvedValueOnce(answer(404, {}));
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'unreadable' });
    requestJira.mockResolvedValueOnce(answer(403, {}));
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'unreadable' });
    requestJira.mockRejectedValueOnce(new Error('offline'));
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'unreadable' });
    requestJira.mockResolvedValueOnce({ ok: true, json: () => Promise.reject(new Error('not json')) });
    expect(await forgeReadTicket('CUST-7')).toEqual({ kind: 'unreadable' });
  });
});
