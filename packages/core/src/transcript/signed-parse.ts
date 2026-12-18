// Reading a transcript file from outside, field by field (P-8: pure). A file comes from another company or from a person's
// disk, so nothing in it is trusted until its shape is checked; whether it is true is `signed-verify.ts`.
import type { AnswerValue, TranscriptEntry } from '../types/answer';
import { asInclusion, asLeaf } from '../log/shape';
import { parseAnchorRecord } from '../anchor/anchor';
import { parseHead, parseReceiptHex } from '../verify/date-file-parse';
import type { SignedTranscript, TranscriptClosure } from './signed';

const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isShort = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function isAnswerValue(v: unknown): v is AnswerValue {
  return typeof v === 'boolean' || typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
}

/** Shape check for one entry: enough that `verifyChain` can run. Anything it cannot hash fails the chain itself. */
export function isTranscriptEntry(v: unknown): v is TranscriptEntry {
  if (!isObj(v)) return false;
  const d = v['decision'];
  return (
    typeof v['n'] === 'number' &&
    typeof v['ticket'] === 'string' &&
    typeof v['fileHash'] === 'string' &&
    typeof v['probeId'] === 'string' &&
    typeof v['probeText'] === 'string' &&
    typeof v['prevHash'] === 'string' &&
    typeof v['hash'] === 'string' &&
    isObj(d) &&
    (d['kind'] === 'release' || d['kind'] === 'refuse') &&
    (v['answer'] === undefined || isAnswerValue(v['answer']))
  );
}

function asClosure(v: unknown): TranscriptClosure | undefined {
  if (!isObj(v)) return undefined;
  const leaf = asLeaf(v['leaf']);
  const inclusion = asInclusion(v['inclusion']);
  const head = parseHead(v['head']);
  if (leaf === undefined || inclusion === undefined || head === undefined) return undefined;
  const anchor = v['anchor'] === undefined ? undefined : parseAnchorRecord(v['anchor']);
  const anchorReceipt = parseReceiptHex(v['anchorReceipt'], anchor !== undefined);
  if ((v['anchor'] !== undefined && anchor === undefined) || anchorReceipt === null) return undefined;
  return { leaf, inclusion, head, ...(anchor === undefined ? {} : { anchor }), ...(anchorReceipt === undefined ? {} : { anchorReceipt }) };
}

/** A version 2 file, or undefined for anything else (a version 1 file, a bare array, junk). Never throws. */
export function parseSignedTranscript(v: unknown): SignedTranscript | undefined {
  if (!isObj(v) || v['v'] !== 2) return undefined;
  const { owner, partner, scope, entries, count, finalHash, at, sig } = v;
  if (!isObj(owner) || !isObj(partner)) return undefined;
  if (!HEX32.test(String(owner['org'])) || !HEX64.test(String(owner['signKey'])) || !isShort(owner['fingerprint'], 40)) return undefined;
  if (!HEX32.test(String(partner['org'])) || !isShort(partner['fingerprint'], 40)) return undefined;
  if (!isShort(scope, 64) || !Array.isArray(entries) || !entries.every(isTranscriptEntry)) return undefined;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return undefined;
  if (typeof finalHash !== 'string' || !HEX64.test(finalHash) || !isShort(at, 40)) return undefined;
  if (typeof sig !== 'string' || !/^[0-9a-f]{128}$/.test(sig)) return undefined;
  const closed = v['closed'] === undefined ? undefined : asClosure(v['closed']);
  if (v['closed'] !== undefined && closed === undefined) return undefined;
  return {
    v: 2,
    owner: { org: owner['org'] as string, signKey: owner['signKey'] as string, fingerprint: owner['fingerprint'] as string },
    partner: { org: partner['org'] as string, fingerprint: partner['fingerprint'] as string },
    scope,
    entries: entries as TranscriptEntry[],
    count,
    finalHash,
    at,
    ...(closed === undefined ? {} : { closed }),
    sig,
  };
}

/** The same, from the text of a file. */
export function parseSignedTranscriptText(text: string): SignedTranscript | undefined {
  try {
    return parseSignedTranscript(JSON.parse(text));
  } catch {
    return undefined;
  }
}
