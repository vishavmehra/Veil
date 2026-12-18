// The diagnosis block as it is drawn (task p0-asker-display). Seen live: the agent's conclusion appeared as the JSON it
// travelled as, `{"kind":"cause","cause":"cz.old-cookie",...}`. Rendered here with that exact text; the page must read
// as sentences and show the answers the conclusion rests on.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AnswerItem } from '@veil/core';
import packJson from '../../packs/demo.pack.json';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import { validatePack } from '../../packages/core/src/agent/packs';
import { initialCandidates } from '../../packages/core/src/agent/planner';
import { DiagnosisBlock } from '../../static/panel/DiagnosisBlock';

const checked = validatePack(packJson);
if (!checked.ok) throw new Error('the demo pack is invalid');
const pack = checked.pack;
const textOf = (id: string): string => pack.probes.find((p) => p.id === id)?.text ?? '';
const history = [
  { probeId: 'pb.count-5xx', probeText: textOf('pb.count-5xx'), answer: 0 },
  { probeId: 'pb.refresh-errors', probeText: textOf('pb.refresh-errors'), answer: false },
  { probeId: 'pb.401-soon-after-refresh', probeText: textOf('pb.401-soon-after-refresh'), answer: 1 },
  { probeId: 'pb.401-long-after-refresh', probeText: textOf('pb.401-long-after-refresh'), answer: 0 },
];
const answers: AnswerItem[] = history.map((h) => ({ probeId: `id-${h.probeId}`, probeText: h.probeText, value: h.answer, costBits: 0, tick: 1 }));
const render = (raw: string, got: AnswerItem[] = answers): string => renderToStaticMarkup(createElement(DiagnosisBlock, { raw, answers: got }));

describe('DiagnosisBlock', () => {
  const raw = JSON.stringify(diagnose(pack, initialCandidates(pack), history));
  const html = render(raw);

  it('reads as sentences: the cause, what to check, the answers it rests on, and the basis', () => {
    expect(html).toContain('Likely cause');
    expect(html).toContain('The old session cookie is still sent after a refresh');
    expect(html).toContain('What to check: Check that the client replaces its stored session cookie');
    expect(html).toContain('The answers it rests on:');
    expect(html).toContain('Between 1 and 4');
    expect(html).toContain('Based on 4 answers. 0 bits of budget used.');
  });

  it('shows none of the JSON it came as, and no id', () => {
    expect(html).not.toContain('&quot;kind&quot;'); // the questions themselves quote strings; the JSON keys must not appear
    expect(html).not.toContain('&quot;cause&quot;');
    expect(html).not.toContain('{');
    expect(html).not.toContain('cz.');
    expect(html).not.toContain('citations');
  });

  it('says so, in words, when it cannot show the conclusion', () => {
    const odd = render('{"kind":"cause","cause":"cz.gone","citations":[]}');
    expect(odd).toContain('could not be shown');
    expect(odd).not.toContain('cz.gone');
  });

  it('lists the causes that still fit, by title, when none was settled', () => {
    const open = render(JSON.stringify(diagnose(pack, initialCandidates(pack), [])), []);
    expect(open).toContain('Not determined.');
    expect(open).toContain('Causes that still fit:');
    for (const c of pack.causes) expect(open).toContain(c.title);
    expect(open).not.toContain('cz.');
  });
});
