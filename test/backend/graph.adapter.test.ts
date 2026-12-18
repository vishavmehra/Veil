// The Teamwork Graph adapter reads both `success` and `rejected`, and its errors name counts and field keys only.
import { describe, expect, it } from 'vitest';
import type { GraphDocument } from '@veil/core';
import { graphPortFrom, type GraphSdk } from '../../src/store/graph';

const object = { id: 'veil:bound:x', displayName: 'CANARY-NAME' } as unknown as GraphDocument;
type Reply = Awaited<ReturnType<GraphSdk['setObjects']>>;

function port(reply: Reply | Error) {
  const calls: { objects: unknown[]; connectionId: string }[] = [];
  const sdk: GraphSdk = {
    async setObjects(request) {
      calls.push(request);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { port: graphPortFrom(sdk, async () => 'https://x.atlassian.net'), calls };
}

describe('graphPortFrom', () => {
  it('sends one object with the connection id, and resolves when it is accepted', async () => {
    const { port: p, calls } = port({ success: true, results: { accepted: [{ entityType: 'atlassian:document', entityId: { id: 'veil:bound:x' } }], rejected: [] } });
    await expect(p.putObject('conn-1', object)).resolves.toBeUndefined();
    expect(calls).toEqual([{ objects: [object], connectionId: 'conn-1' }]);
  });

  it('hands the site address through', async () => {
    expect(await port({ success: true }).port.siteUrl()).toBe('https://x.atlassian.net');
  });

  it('throws when the call fails', async () => {
    await expect(port({ success: false, error: 'boom' }).port.putObject('c', object)).rejects.toThrow(
      /success=false rejected=0.*error=boom/,
    );
  });

  it('throws when the call succeeds but an object is rejected, naming the fields and not the object', async () => {
    const reply: Reply = {
      success: true,
      results: {
        rejected: [
          {
            key: { entityType: 'atlassian:document', entityId: { id: 'veil:bound:x' } },
            errors: [
              { key: 'associations', message: 'CANARY-MESSAGE' },
              { key: 'url', message: 'CANARY-MESSAGE' },
            ],
          },
        ],
      },
    };
    const err = await port(reply)
      .port.putObject('c', object)
      .then(
        () => undefined,
        (e: unknown) => e as Error,
      );
    expect(err?.message).toMatch(/success=true rejected=1 fields=associations,url/);
    expect(err?.message).not.toContain('CANARY-NAME');
    expect(err?.message).not.toContain('CANARY-MESSAGE');
  });

  it('lets an SDK exception through', async () => {
    await expect(port(new Error('403')).port.putObject('c', object)).rejects.toThrow('403');
  });
});
