// P2: reading a process proof file (docs/plans/p2-process-absence-proofs.md §6). The file comes from outside, so every field is
// checked for type and size before anything is hashed.
import { describe, expect, it } from 'vitest';
import { PROCESS_PROOF_MAX_LEAVES } from '../../packages/core/src/config';
import { parseProcessProofFile } from '../../packages/core/src/log/process-file';
import type { ProcessProofFile } from '../../packages/core/src/types/process';

const leaf = (seq: number) => ({
  seq,
  type: 'issue.transitioned',
  subject: `10${seq}`,
  actorHash: '123456',
  sourceAt: 1_765_000_000_000,
  sourceId: `chg-${seq}:issue.transitioned`,
  digest: '987654321',
  salt: 'ab'.repeat(16),
});

const file = (): ProcessProofFile =>
  ({
    v: 1,
    signKey: 'cd'.repeat(32),
    proof: {
      v: 1,
      head: { org: 'org-a', size: 9, root: '555', at: '2026-12-18T10:00:00Z', sig: 'ef'.repeat(32) },
      rule: { kind: 'never', type: 'key.rotated' },
      from: 2,
      to: 4,
      leaves: [leaf(2), leaf(3)],
      path: ['11', '22', '33'],
    },
  }) as ProcessProofFile;

const text = (f: unknown): string => JSON.stringify(f);
type Edit = readonly [path: readonly (string | number)[], value: unknown];
/** The genuine file with each edit applied; an edit whose value is `undefined` deletes the field. */
function bend(...edits: Edit[]): string {
  const root = JSON.parse(text(file())) as Record<string, unknown>;
  for (const [path, value] of edits) {
    let node: Record<string | number, unknown> = root;
    for (const k of path.slice(0, -1)) node = node[k] as Record<string | number, unknown>;
    const last = path[path.length - 1] as string | number;
    if (value === undefined) delete node[last];
    else node[last] = value;
  }
  return text(root);
}

describe('parseProcessProofFile', () => {
  it('reads a genuine file back unchanged (control), pretty-printed or not', () => {
    expect(parseProcessProofFile(text(file()))).toEqual(file());
    expect(parseProcessProofFile(JSON.stringify(file(), null, 2))).toEqual(file());
  });

  it('reads both rule kinds', () => {
    const rule = { kind: 'needs-earlier', trigger: 'issue.transitioned', needs: 'approval.added', sameSubject: true };
    expect(parseProcessProofFile(bend([['proof', 'rule'], rule]))?.proof.rule).toEqual(rule);
  });

  it('refuses text that is not JSON, and JSON that is not a file', () => {
    for (const t of ['', 'not json', '[]', 'null', '1', '{}', '"x"']) expect(parseProcessProofFile(t), t).toBeUndefined();
  });

  it('refuses a wrong version of the file or of the proof', () => {
    expect(parseProcessProofFile(bend([['v'], 2]))).toBeUndefined();
    expect(parseProcessProofFile(bend([['proof', 'v'], 2]))).toBeUndefined();
  });

  it('refuses a key that is not 64 hex characters', () => {
    for (const k of ['', 'zz'.repeat(32), 'cd'.repeat(31), 'CD'.repeat(32), 7]) {
      expect(parseProcessProofFile(bend([['signKey'], k])), String(k)).toBeUndefined();
    }
  });

  it('refuses a head with a field of the wrong type or size', () => {
    const edits: Edit[] = [
      [['proof', 'head', 'size'], -1],
      [['proof', 'head', 'size'], 1.5],
      [['proof', 'head', 'root'], 12],
      [['proof', 'head', 'root'], '9'.repeat(200)],
      [['proof', 'head', 'org'], 'x'.repeat(300)],
      [['proof', 'head', 'sig'], undefined],
      [['proof', 'head'], null],
    ];
    for (const edit of edits) expect(parseProcessProofFile(bend(edit)), JSON.stringify(edit)).toBeUndefined();
  });

  it('refuses a rule that is not one of the closed list', () => {
    for (const rule of [
      { kind: 'never', type: 'nope' },
      { kind: 'never' },
      { kind: 'needs-earlier', trigger: 'issue.created', needs: 'issue.created' },
      { kind: 'needs-earlier', trigger: 'issue.created', needs: 'issue.created', sameSubject: 'yes' },
      { kind: 'run', code: 'process.exit()' },
      'never',
      null,
    ]) {
      expect(parseProcessProofFile(bend([['proof', 'rule'], rule])), JSON.stringify(rule)).toBeUndefined();
    }
  });

  it('refuses a leaf that is missing a field, has a wrong type, or has an oversized string', () => {
    const bad: Record<string, unknown>[] = [
      { type: 'issue.nope' },
      { seq: -1 },
      { seq: 2.5 },
      { sourceAt: '1' },
      { digest: 'abc' },
      { digest: 77 },
      { subject: 'x'.repeat(129) },
      { salt: 'ab'.repeat(40) },
      { subject: undefined },
    ];
    for (const change of bad) {
      expect(parseProcessProofFile(bend([['proof', 'leaves', 0], { ...leaf(2), ...change }])), JSON.stringify(change)).toBeUndefined();
    }
    expect(parseProcessProofFile(bend([['proof', 'leaves', 0], null]))).toBeUndefined();
  });

  it('refuses a path that is not a short list of canonical decimal strings', () => {
    for (const path of [[1], ['0x12'], ['012'], ['1.5'], ['-3'], ['9'.repeat(81)], 'abc', null, Array.from({ length: 129 }, () => '1')]) {
      expect(parseProcessProofFile(bend([['proof', 'path'], path])), JSON.stringify(path)).toBeUndefined();
    }
  });

  it('refuses a range that is not whole numbers, or that holds more leaves than the cap', () => {
    expect(parseProcessProofFile(bend([['proof', 'from'], 1.5]))).toBeUndefined();
    expect(parseProcessProofFile(bend([['proof', 'to'], '4']))).toBeUndefined();
    const many = Array.from({ length: PROCESS_PROOF_MAX_LEAVES + 1 }, (_, i) => leaf(i));
    expect(parseProcessProofFile(bend([['proof', 'leaves'], many]))).toBeUndefined();
  });

  it('drops anything it does not know, so an unknown field cannot ride along into what is checked', () => {
    const read = parseProcessProofFile(
      bend([['extra'], 1], [['proof', 'note'], 'x'], [['proof', 'leaves', 0, 'extra'], 2]),
    );
    expect(read).toEqual(file());
  });
});
