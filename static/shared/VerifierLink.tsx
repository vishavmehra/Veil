// The open verifier as one file (roadmap §2.2 item 10; the hosted copy was removed, D-46). `scripts/pack-verifier.mjs` writes it
// into this bundle's own `verifier/` folder at build time, so the link is relative and the file is served from the app's own
// origin: no external host. The `download` attribute saves it; the auditor then opens it from disk.
// VERIFY IN FORGE: the Custom UI frame serves `./verifier/veil-verifier.html` from the bundle folder (as it serves the prover
// files under `./prover/`, U-15) and lets a link with `download` save it. If not, the page's file is still in the repository:
// `npm run build:verifier` writes `verifier/dist/veil-verifier.html`.
import { t } from './copy';

export const VERIFIER_FILE = './verifier/veil-verifier.html';

export function VerifierLink() {
  return (
    <p className="vl-muted">
      <a className="vl-link" href={VERIFIER_FILE} download="veil-verifier.html">{t('tx.verifier.get')}</a> {t('tx.verifier.get.note')}
    </p>
  );
}
