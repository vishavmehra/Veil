// The open verifier is offered as one file from the app (roadmap §2.2 item 10, D-46: no hosted copy). The link is relative, so the
// file is served from the bundle's own folder, and `scripts/pack-verifier.mjs` must put it in every bundle that shows the link.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PACKED_NAME } from '../../scripts/pack-verifier.mjs';
import { COPY } from '../../static/shared/copy';
import { VERIFIER_FILE, VerifierLink } from '../../static/shared/VerifierLink';

describe('the link to the open verifier file', () => {
  it('is a relative download of the file the packer writes, with its words from copy.ts', () => {
    expect(VERIFIER_FILE).toBe(`./verifier/${PACKED_NAME}`);
    const html = renderToStaticMarkup(createElement(VerifierLink));
    expect(html).toContain(`href="${VERIFIER_FILE}"`);
    expect(html).toContain('download="veil-verifier.html"');
    expect(html).toContain(COPY['tx.verifier.get']);
    expect(html).not.toMatch(/https?:|\/\//); // no address of any host: the file is the app's own
  });

  it('is shown next to both file exports, and the packer writes the file into every bundle that shows it', () => {
    const shown = (path: string): boolean => readFileSync(path, 'utf8').includes('<VerifierLink />');
    expect(shown('static/shared/TranscriptPanel.tsx')).toBe(true); // the signed transcript export: in the veil and portal bundles
    expect(shown('static/veil/DateFileDownload.tsx')).toBe(true); // the verified-date file
    const packer = readFileSync('scripts/pack-verifier.mjs', 'utf8');
    const ignore = readFileSync('.gitignore', 'utf8');
    for (const bundle of ['veil', 'portal']) {
      expect(packer, bundle).toContain(`static/${bundle}/public/verifier`);
      expect(ignore, bundle).toContain(`/static/${bundle}/public/verifier/`);
    }
  });
});
