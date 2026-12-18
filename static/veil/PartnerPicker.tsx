// Choose one of the partners this site has paired with, or add one by id. The list is what `partner.list` returns; the
// browser also remembers it (static/shared/store.ts) so a screen has something to show before the backend answers and
// when it cannot.
import { useEffect, useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { partnerName } from '../shared/format';
import { loadPartnerList, partnersFrom } from '../shared/site-reads';
import { knownPartners, rememberPartner, rememberPartnerId } from '../shared/store';
import type { KnownPartner } from '../shared/store';
import { Button, Field } from '../shared/ui';

export function usePartners(): { partners: KnownPartner[]; refresh: () => void } {
  const [partners, setPartners] = useState<KnownPartner[]>(() => knownPartners());
  useEffect(() => {
    let alive = true;
    loadPartnerList(forgeInvoke).then(
      (list) => {
        // The backend's list is the record. It is shown as it came, so a frame that cannot keep `localStorage` still lists
        // its partners; remembering it is only so the next screen has something to show before the backend answers.
        const merged = partnersFrom(list, knownPartners());
        for (const p of merged) rememberPartner(p);
        if (alive) setPartners(merged);
      },
      () => {
        /* outside Forge or the backend is unreachable: the remembered list stands, and the id field still works */
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return { partners, refresh: () => { setPartners(knownPartners()); } };
}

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
              <option key={p.id} value={p.id}>{partnerName(p.id, partners)}</option>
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
