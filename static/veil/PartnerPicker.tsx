// Choose one of the partners this site has paired with, or add one by id. The list comes from `usePartners`
// (static/shared/partners.ts): what `partner.list` returns, and the browser's remembered copy until it answers.
import { useState } from 'react';
import { t } from '../shared/copy';
import { partnerOptionText } from '../shared/format';
import { usePartners } from '../shared/partners';
import { rememberPartnerId } from '../shared/store';
import { Button, Field } from '../shared/ui';

export { usePartners };

export function PartnerPicker(props: { value: string | undefined; onChange: (id: string | undefined) => void }) {
  const { partners, refresh } = usePartners();
  const [manual, setManual] = useState('');
  const current = props.value ?? partners[0]?.id;

  return (
    <div>
      {partners.length === 0 ? (
        <p className="vl-muted">{t('tx.pair.none')}</p>
      ) : (
        <Field label={t('tx.insp.partner')}>
          <select value={current ?? ''} onChange={(e) => { props.onChange(e.target.value); }}>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>{partnerOptionText(p.id, partners)}</option>
            ))}
          </select>
        </Field>
      )}
      <div className="vl-row">
        <Field label={t('tx.panel.partner.manual')}>
          <input type="text" value={manual} onChange={(e) => { setManual(e.target.value); }} />
        </Field>
        <Button
          onClick={() => {
            const id = manual.trim();
            if (id === '') return;
            rememberPartnerId(id);
            refresh();
            props.onChange(id);
            setManual('');
          }}
        >
          {t('tx.pair.manual')}
        </Button>
      </div>
    </div>
  );
}
