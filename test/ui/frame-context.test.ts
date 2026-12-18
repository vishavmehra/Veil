// A portal request opened once in three loads with "This request could not be identified" (live check 2026-12-18); a reload
// fixed it. The context read must be repeated, briefly, before the screen asks a person to type the key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRAME_CONTEXT_ATTEMPTS, FRAME_CONTEXT_RETRY_MS } from '@veil/core';

const bridge = vi.hoisted(() => ({ getContext: vi.fn() }));
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: bridge.getContext } }));

import { keyFromExtension, readFrameContext } from '../../static/shared/bridge';

const withKey = (key: string) => ({ siteUrl: 'https://site.example', extension: { request: { key } } });

beforeEach(() => {
  vi.useFakeTimers();
  bridge.getContext.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('keyFromExtension', () => {
  it('reads the documented portal and issue fields', () => {
    expect(keyFromExtension({ request: { key: 'SUPP-1', typeId: 7 } })).toBe('SUPP-1'); // jiraServiceManagement:portalRequestDetailPanel
    expect(keyFromExtension({ issue: { key: 'NWF-2' } })).toBe('NWF-2'); // jira:issuePanel
    expect(keyFromExtension({ request: {} })).toBeUndefined();
    expect(keyFromExtension(undefined)).toBeUndefined();
  });
});

describe('readFrameContext', () => {
  it('answers at once when the key is there', async () => {
    bridge.getContext.mockResolvedValue(withKey('SUPP-1'));
    await expect(readFrameContext()).resolves.toEqual({ key: 'SUPP-1', siteUrl: 'https://site.example' });
    expect(bridge.getContext).toHaveBeenCalledTimes(1);
  });

  it('asks again when the first context has no key yet, and uses the key once it comes', async () => {
    bridge.getContext
      .mockResolvedValueOnce({ siteUrl: 'https://site.example', extension: { request: {} } })
      .mockResolvedValueOnce({ siteUrl: 'https://site.example', extension: {} })
      .mockResolvedValue(withKey('SUPP-1'));
    const read = readFrameContext();
    await vi.advanceTimersByTimeAsync(FRAME_CONTEXT_RETRY_MS * 2);
    await expect(read).resolves.toEqual({ key: 'SUPP-1', siteUrl: 'https://site.example' });
    expect(bridge.getContext).toHaveBeenCalledTimes(3);
  });

  it('asks again when the bridge is not up yet', async () => {
    bridge.getContext.mockRejectedValueOnce(new Error('Unable to establish a connection with the Custom UI bridge')).mockResolvedValue(withKey('SUPP-1'));
    const read = readFrameContext();
    await vi.advanceTimersByTimeAsync(FRAME_CONTEXT_RETRY_MS);
    await expect(read).resolves.toMatchObject({ key: 'SUPP-1' });
  });

  it('gives up with no key after the last attempt, so the screen can ask a person', async () => {
    bridge.getContext.mockResolvedValue({ siteUrl: 'https://site.example', extension: {} });
    const read = readFrameContext();
    await vi.advanceTimersByTimeAsync(FRAME_CONTEXT_RETRY_MS * FRAME_CONTEXT_ATTEMPTS);
    await expect(read).resolves.toEqual({ key: undefined, siteUrl: 'https://site.example' });
    expect(bridge.getContext).toHaveBeenCalledTimes(FRAME_CONTEXT_ATTEMPTS);
  });

  it('outside Forge every read fails and the answer is no key, no site', async () => {
    bridge.getContext.mockRejectedValue(new Error('no bridge'));
    const read = readFrameContext();
    await vi.advanceTimersByTimeAsync(FRAME_CONTEXT_RETRY_MS * FRAME_CONTEXT_ATTEMPTS);
    await expect(read).resolves.toEqual({ key: undefined, siteUrl: undefined });
    expect(bridge.getContext).toHaveBeenCalledTimes(FRAME_CONTEXT_ATTEMPTS);
  });
});
