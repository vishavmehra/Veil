// Test-only: the public time-stamp service, played by a function on a fake site's platform, so the anchoring runs with no network.
// It reads the digest out of the 59-byte request the way a real service does and answers with a reply of the same nesting
// (`timestampReply`). `mode` plays the ways a real service goes wrong.
import type { Site } from '../backend/harness';
import { timestampReply } from './timestamp-reply';

export type TsaMode = 'ok' | 'http-error' | 'throws' | 'garbage' | 'other-digest' | 'refuses' | 'too-large' | 'empty';

export interface FakeTsa {
  mode: TsaMode;
  calls: { url: string; request: Uint8Array; limits: { timeoutMs: number; maxBytes: number } }[];
}

const hexOf = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** `YYYYMMDDHHMMSS.mmmZ` of an epoch time: the way a service writes `genTime`. */
export const generalizedOf = (ms: number): string => new Date(ms).toISOString().replace(/[-:T]/g, '').replace(/\.(\d{3})Z$/, '.$1Z');

/** Puts the fake service on `site`, answering with the site's own clock as the service time. */
export function attachTsa(site: Site): FakeTsa {
  const tsa: FakeTsa = { mode: 'ok', calls: [] };
  site.platform.fetchTimestamp = async (url, request, limits) => {
    tsa.calls.push({ url, request, limits });
    const digestHex = hexOf(request.subarray(24, 56));
    const reply = (digest = digestHex) => timestampReply({ digestHex: digest, genTime: generalizedOf(site.clock.now), serial: [0x0a, tsa.calls.length] });
    switch (tsa.mode) {
      case 'ok':
        return { status: 200, body: reply() };
      case 'http-error':
        return { status: 503, body: new Uint8Array(0) };
      case 'throws':
        throw new Error('network: timeout');
      case 'garbage':
        return { status: 200, body: Uint8Array.from([1, 2, 3, 4]) };
      case 'other-digest':
        return { status: 200, body: reply('ee'.repeat(32)) };
      case 'refuses':
        return { status: 200, body: timestampReply({ digestHex, status: 2 }) };
      case 'too-large':
        return { status: 200, body: new Uint8Array(0), tooLarge: true };
      case 'empty':
        return { status: 200, body: new Uint8Array(0) };
    }
  };
  return tsa;
}
