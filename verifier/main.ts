// The open verifier page (roadmap §2.2 item 10). It wires two file inputs to `check.ts` and writes the result into the page.
// Every piece of text from a file is put in with `textContent`, never as HTML: a file comes from another company.
// No request is made from here: files are read with the File API and the page holds its own key (see check.ts, index.html).
import { hexToBytes, type CheckResult, type DateFileVerdict, type TranscriptCheck } from '@veil/core';
import { tAny as t, type AnyCopyId as CopyId } from '../static/shared/copy';
import { formatBytes } from '../static/shared/format';
import earlierSample from './examples/earlier-history-fingerprint.json?raw';
import dateSample from './examples/verified-date.json?raw';
import transcriptSample from './examples/transcript.json?raw';
import { checkTranscriptFile, circuitOfId, makeVerifier, PINNED_KEYS, type DateFileReport, type ReceiptInfo, type TranscriptFileReport, type TranscriptVerdict } from './check';
import type { Snarkjs } from './snark';

/** snarkjs's browser script, loaded by index.html before this one. */
declare const snarkjs: Snarkjs;

/** A file larger than this is not a Veil file; reading it would only freeze the page. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

type Attrs = Readonly<Record<string, string>>;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, attrs: Attrs = {}): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
const list = (ids: readonly CopyId[]): HTMLUListElement => {
  const ul = el('ul');
  for (const id of ids) ul.append(el('li', t(id)));
  return ul;
};

const verifier = makeVerifier(snarkjs);

/** A result region that screen readers announce when it changes. */
const region = (): HTMLDivElement => el('div', undefined, { role: 'status', 'aria-live': 'polite' });

const MARK: Record<CheckResult['status'], string> = { pass: '✓', fail: '✕', skipped: '–' };

/** One line of a check list; `label` is the sentence for the check, `sub` marks a sub-supplier's date check. */
function checkRow(c: { status: CheckResult['status']; reason?: string }, label: string, sub = false): HTMLLIElement {
  const row = el('li', undefined, { class: c.status });
  row.append(el('span', `${MARK[c.status]} ${t(`tx.verifier.status.${c.status}` as CopyId)}`, { class: 'badge' }));
  row.append(el('span', sub ? t('tx.verifier.check.sub', { check: label }) : label));
  if (c.reason !== undefined) row.append(el('code', t('tx.verifier.reason', { reason: c.reason })));
  return row;
}
const dateRow = (c: CheckResult): HTMLLIElement =>
  checkRow(c, t(`tx.verifier.check.${c.id}` as CopyId), c.of === 'sub');
const transcriptRow = (c: TranscriptCheck): HTMLLIElement => checkRow(c, t(`tx.verifier.tcheck.${c.id}` as CopyId));

/**
 * A receipt that agreed with its file: what was read, a button to save the service's reply as a file, and the one command that
 * checks the service's own signature. The page does not check that signature (the copy says so). Saving is a file made in the page
 * from the receipt's own bytes (a Blob and an anchor with `download`): no request.
 * VERIFY IN FORGE: a download from the sandboxed frame, as for the other exports (static/shared/download.ts).
 */
function receiptBlock(service: string, info: ReceiptInfo): HTMLElement {
  const out = el('div', undefined, { class: 'receipt' });
  const save = el('button', t('tx.verifier.receipt.save'), { type: 'button' });
  save.addEventListener('click', () => {
    const bytes = hexToBytes(info.receiptHex);
    if (bytes === undefined) return;
    const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/timestamp-reply' }));
    el('a', undefined, { href: url, download: 'veil-receipt.tsr' }).click();
    setTimeout(() => { URL.revokeObjectURL(url); }, 60_000); // not at once: a download that has not started reading would be cancelled
  });
  out.append(
    el('p', t('tx.verifier.receipt.read')),
    save,
    el('p', t('tx.verifier.receipt.how', { service })),
    el('pre', t('tx.verifier.receipt.cmd', { digest: info.digest })),
  );
  return out;
}

function dateResult(verdict: DateFileVerdict, earlierInvalid: boolean, receipt?: ReceiptInfo): HTMLElement {
  const out = el('div');
  out.append(el('p', t(verdict.ok ? 'tx.verifier.date.ok' : 'tx.verifier.date.bad'), { class: verdict.ok ? 'verdict pass' : 'verdict fail' }));
  const f = verdict.facts;
  if (f !== undefined) {
    const day = new Date(f.planDay).toISOString().slice(0, 10);
    // P1 item 3: the statement of the circuit the date was checked against (a passing date names a pinned key).
    out.append(el('p', t(circuitOfId(f.circuitId) === 'staffed' ? 'tx.bound.comment.staffed' : 'tx.bound.comment', { b: f.boundDays, d: day })));
    out.append(el('p', t('tx.verifier.date.ids', { org: f.org, n: f.headSize, ref: f.milestoneRef })));
    if (f.anchor !== undefined) out.append(el('p', t('tx.verifier.date.anchor', { at: f.anchor.anchoredAt, service: f.anchor.service, ref: f.anchor.ref })));
    if (f.anchor !== undefined && receipt !== undefined) out.append(receiptBlock(f.anchor.service, receipt));
    if (f.sub !== undefined) {
      out.append(el('p', t('tx.bound.upstream', { u: f.sub.boundDays })));
      out.append(el('p', t('tx.verifier.date.sub', { org: f.sub.org })));
      out.append(el('p', t('tx.bound.upstream.limit', { partner: 'the supplier' })));
    }
  }
  if (earlierInvalid) out.append(el('p', t('tx.verifier.earlier.invalid')));
  const ul = el('ul', undefined, { class: 'checks' });
  for (const c of verdict.checks) ul.append(dateRow(c));
  out.append(ul);
  return out;
}

/** A signed export: the verdict, what it states when it passed, whether it is closed, and every check. */
function signedResult(r: Extract<TranscriptFileReport, { kind: 'signed' }>): HTMLElement {
  const out = el('div');
  const { verdict } = r;
  const f = verdict.facts;
  if (f === undefined) {
    out.append(el('p', t('tx.verifier.transcript.signed.bad'), { class: 'verdict fail' }));
  } else {
    out.append(el('p', t('tx.verifier.transcript.signed.ok', { n: f.entries, r: f.released, f: f.refused }), { class: 'verdict pass' }));
    out.append(el('p', t('tx.verifier.transcript.signed.who', { at: f.signedAt, owner: f.owner, partner: f.partner, scope: f.scope })));
    out.append(el('p', t(f.closed ? 'tx.verifier.transcript.closed' : 'tx.verifier.transcript.open')));
    out.append(el('p', t('tx.verifier.transcript.hash', { h: f.finalHash })));
    if (f.anchor !== undefined) out.append(el('p', t('tx.verifier.date.anchor', { at: f.anchor.anchoredAt, service: f.anchor.service, ref: f.anchor.ref })));
    if (f.anchor !== undefined && r.receipt !== undefined) out.append(receiptBlock(f.anchor.service, r.receipt));
  }
  const ul = el('ul', undefined, { class: 'checks' });
  for (const c of verdict.checks) ul.append(transcriptRow(c));
  out.append(ul);
  return out;
}

function transcriptResult(report: TranscriptFileReport): HTMLElement {
  if (report.kind === 'signed') return signedResult(report);
  const out = el('div');
  const v: TranscriptVerdict = report.verdict;
  switch (v.kind) {
    case 'invalid':
      out.append(el('p', t('tx.verifier.transcript.invalid'), { class: 'verdict fail' }));
      break;
    case 'broken':
      out.append(el('p', t('tx.verifier.transcript.bad', { n: v.at }), { class: 'verdict fail' }));
      break;
    case 'intact':
      out.append(el('p', t('tx.verifier.transcript.ok', { n: v.entries, r: v.released, f: v.refused }), { class: 'verdict pass' }));
      if (v.finalHash !== undefined) out.append(el('p', t('tx.verifier.transcript.hash', { h: v.finalHash })));
      out.append(el('p', t('tx.verifier.transcript.unsigned')));
      break;
    default: {
      const never: never = v;
      return never;
    }
  }
  return out;
}

type Read = { text: string } | { error: string };

async function readFile(file: File): Promise<Read> {
  if (file.size > MAX_FILE_BYTES) return { error: t('tx.portal.file.toolarge', { max: formatBytes(MAX_FILE_BYTES) }) };
  try {
    return { text: await file.text() };
  } catch {
    return { error: t('tx.verifier.read.failed') };
  }
}

const failure = (message: string): HTMLParagraphElement => el('p', message, { class: 'verdict fail' });

function picker(labelId: CopyId, onFile: (file: File) => void): HTMLLabelElement {
  const input = el('input', undefined, { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file !== undefined) onFile(file);
  });
  const label = el('label', undefined, { class: 'pick' });
  label.append(el('span', t(labelId)), input);
  return label;
}

function build(root: HTMLElement): void {
  document.title = t('tx.verifier.title');
  const transcriptOut = region();
  const dateOut = region();
  let dateText: string | undefined;
  let earlierText: string | undefined;

  const showTranscript = (read: Read): void => {
    transcriptOut.replaceChildren('error' in read ? failure(read.error) : transcriptResult(checkTranscriptFile(read.text)));
  };
  /** Runs when the date file or the earlier fingerprint changes. The pairing check takes about a second. */
  const showDate = async (): Promise<void> => {
    if (dateText === undefined) return;
    dateOut.replaceChildren(el('p', t('tx.verifier.reading')));
    const { verdict, earlierInvalid, receipt }: DateFileReport = await verifier.checkDateFile(dateText, earlierText);
    dateOut.replaceChildren(dateResult(verdict, earlierInvalid, receipt));
  };

  const transcriptSection = el('section');
  transcriptSection.append(
    el('h2', t('tx.verifier.transcript.title')),
    picker('tx.verifier.transcript.pick', (file) => void readFile(file).then(showTranscript)),
    transcriptOut,
  );
  const dateSection = el('section');
  dateSection.append(
    el('h2', t('tx.verifier.date.title')),
    picker('tx.verifier.date.pick', (file) => {
      void readFile(file).then((read) => {
        dateText = 'text' in read ? read.text : undefined;
        if ('error' in read) dateOut.replaceChildren(failure(read.error));
        else void showDate();
      });
    }),
    picker('tx.verifier.earlier.pick', (file) => {
      void readFile(file).then((read) => {
        earlierText = 'text' in read ? read.text : undefined;
        void showDate();
      });
    }),
    dateOut,
  );

  const sample = el('button', t('tx.verifier.sample'), { type: 'button' });
  sample.addEventListener('click', () => {
    showTranscript({ text: transcriptSample });
    dateText = dateSample;
    earlierText = earlierSample;
    void showDate();
  });
  const sampleRow = el('p', undefined, { class: 'sample' });
  sampleRow.append(sample, el('span', t('tx.verifier.sample.note')));

  const yes = el('section');
  yes.append(
    el('h2', t('tx.verifier.yes.title')),
    list(['tx.verifier.yes.chain', 'tx.verifier.yes.transcript', 'tx.verifier.yes.closed', 'tx.verifier.yes.signed', 'tx.verifier.yes.inclusion', 'tx.verifier.yes.pairing', 'tx.verifier.yes.optional', 'tx.verifier.yes.receipt']),
    el('p', t('tx.verifier.key', Object.fromEntries(PINNED_KEYS.map((k) => [k.circuit, k.id]))), { class: 'key' }),
  );
  const no = el('section');
  no.append(
    el('h2', t('tx.verifier.no.title')),
    list([
      'tx.verifier.no.rebuilt',
      'tx.verifier.no.complete',
      'tx.verifier.no.close',
      'tx.verifier.no.true',
      'tx.verifier.no.fresh',
      'tx.verifier.no.views',
      'tx.verifier.no.timestamp',
      'tx.verifier.no.receiptsig',
      'gs.limit.bound',
      'gs.limit.setup',
      'gs.limit.review',
    ]),
  );

  const main = el('main');
  main.append(el('h1', t('tx.verifier.title')), el('p', t('tx.verifier.intro')), sampleRow, transcriptSection, dateSection, yes, no);
  root.replaceChildren(main);
}

const root = document.getElementById('app');
if (root !== null) build(root);
