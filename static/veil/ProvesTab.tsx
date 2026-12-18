// "What this proves, and what it does not": the owner-approved statements, verbatim, in the order of content.md §5.
// Nothing here is written for this screen; both lists come from copy.ts so the claims live in one place (I-7).
import { DEFAULT_TICKET_BUDGET_BITS } from '@veil/core';
import { GUARANTEE_IDS, LIMIT_IDS, t } from '../shared/copy';
import { Heading, Titled } from '../shared/ui';

export function ProvesTab() {
  return (
    <Titled title={t('tx.proves.title')}>
      <section aria-labelledby="proves-yes">
        <Heading id="proves-yes" look="sub">{t('tx.proves.guarantees')}</Heading>
        <ol>
          {GUARANTEE_IDS.map((id) => (
            <li key={id}>{t(id, { b: DEFAULT_TICKET_BUDGET_BITS })}</li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="proves-no">
        <Heading id="proves-no" look="sub">{t('tx.proves.limits')}</Heading>
        <ol>
          {LIMIT_IDS.map((id) => (
            <li key={id}>{t(id)}</li>
          ))}
        </ol>
      </section>
    </Titled>
  );
}
