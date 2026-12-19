// Pairing (flow.md §1): invite with a one-time code, join with a code, then both sides compare two fingerprints and
// confirm. Nothing is trusted until the people have looked at the fingerprints.
import { PAIRING_CODE_TTL_MS } from '@veil/core';
import type { Partner, PartnerInvite } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import { checkedLine, domainFailureText, lookupOffered, ownFileLines, skipLine, verifiedDomainOf } from '../shared/domain-identity';
import { usePoll } from '../shared/hooks';
import { loadPartnerList, partnerRows, rowName } from '../shared/site-reads';
import { rememberPartner } from '../shared/store';
import { BudgetMeter, Button, Card, ErrorNote, Field, Fingerprint, Muted, Titled } from '../shared/ui';
import { PartnerNameForm } from './PartnerNameForm';
import { TrackRecord } from './TrackRecord';

const STATE_TEXT: Record<Partner['state'] | 'unknown', CopyId | undefined> = {
  pending: 'tx.pair.state.pending',
  active: undefined,
  suspended: 'tx.pair.state.suspended',
  unknown: undefined,
};

// Every fingerprint on this page is the string the backend returned (`partner.list`, `partner.invite`), shown as it
// came. The page never derives one from an id: that showed a mismatch for an honest pairing (B-07).
const LIST_POLL_MS = 30_000;

export function PartnersTab() {
  const list = usePoll(() => loadPartnerList(forgeInvoke), LIST_POLL_MS, []);
  const rows = list.data === undefined ? [] : partnerRows(list.data);
  const shown = (r: { id: string; name: string; fingerprint: string }): string => rowName(r, list.data?.fingerprint ?? '');
  const [invite, setInvite] = useState<PartnerInvite | undefined>(undefined);
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [ownDomain, setOwnDomain] = useState('');
  const [theirDomain, setTheirDomain] = useState<Record<string, string>>({});
  const [joined, setJoined] = useState<Partner | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | undefined>(undefined); // live check 3, N4: the second press removes

  // `domain` is the one the work was about, so a failed domain check can name it. Any other error is shown as it came.
  async function run(work: () => Promise<void>, domain = ''): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(domainFailureText(message, domain) ?? message);
    } finally {
      setBusy(false);
    }
  }

  const remember = (p: Partner): void => {
    rememberPartner({ id: p.id, name: p.name, state: p.state });
    list.reload();
  };
  const joinedRow = joined === undefined ? undefined : rows.find((r) => r.id === joined.id);
  const lookup = lookupOffered(list.data); // false until the owner approves the request: then pairing is the fingerprint check alone

  return (
    <Titled title={t('tx.pair.title')}>
      {list.data === undefined ? null : <Fingerprint label={t('tx.pair.mine')} value={list.data.fingerprint} />}
      {error === undefined ? null : <ErrorNote message={error} />}

      <Card title={t('tx.pair.invite')} id="invite">
        {lookup ? (
          <div>
            <strong>{t('tx.pair.domain.own.title')}</strong>
            <Muted>{t('tx.pair.domain.own.intro')}</Muted>
            <Field label={t('tx.pair.domain.own')}>
              <input type="text" value={ownDomain} autoComplete="off" onChange={(e) => { setOwnDomain(e.target.value); }} />
            </Field>
            <Muted>{t('tx.pair.domain.own.hint')}</Muted>
          </div>
        ) : null}
        <Button
          isDisabled={busy}
          onClick={() => {
            void run(async () => {
              setInvite(await forgeInvoke('partner.invite', lookup && ownDomain.trim() !== '' ? { domain: ownDomain.trim() } : {}));
            }, ownDomain);
          }}
        >
          {t('tx.pair.create')}
        </Button>
        {invite === undefined ? null : (
          <div>
            <p>{t('tx.pair.code', { m: Math.round(PAIRING_CODE_TTL_MS / 60_000) })}</p>
            <p><span className="vl-muted">{t('tx.pair.join.code')}</span> <code className="vl-mono">{invite.code}</code></p>
            <p><span className="vl-muted">{t('tx.pair.address')}</span> <code className="vl-mono">{invite.inboundUrl}</code></p>
            <Fingerprint label={t('tx.pair.mine')} value={invite.fingerprint} />
            <Muted>{t('tx.pair.fingerprint')}</Muted>
            {invite.identityFile === undefined ? null : (
              <div>
                <Field label={ownFileLines(invite.identityFile).publish}>
                  <textarea className="vl-mono" readOnly rows={10} value={invite.identityFile.text} />
                </Field>
                <Muted>{ownFileLines(invite.identityFile).limit}</Muted>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title={t('tx.pair.join.title')} id="join">
        <Field label={t('tx.pair.join.code')}>
          <input type="text" value={code} autoComplete="off" onChange={(e) => { setCode(e.target.value); }} />
        </Field>
        <Field label={t('tx.pair.join.address')}>
          <input type="text" value={address} autoComplete="off" onChange={(e) => { setAddress(e.target.value); }} />
        </Field>
        <Button
          appearance="primary"
          isDisabled={busy || code.trim() === '' || address.trim() === ''}
          onClick={() => {
            void run(async () => {
              const p = await forgeInvoke('partner.join', { code: code.trim(), inboundUrl: address.trim() });
              setJoined(p);
              remember(p);
              setCode('');
            });
          }}
        >
          {t('tx.pair.join')}
        </Button>
        {joined === undefined ? null : (
          <div>
            {list.data === undefined || joinedRow === undefined ? (
              <Muted>{t('tx.common.loading')}</Muted>
            ) : (
              <div>
                <Fingerprint label={t('tx.pair.mine')} value={list.data.fingerprint} />
                <Fingerprint label={t('tx.pair.theirs')} value={joinedRow.fingerprint} />
                <Muted>{t('tx.pair.fingerprint')}</Muted>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title={t('tx.pair.list')} id="partners">
        {list.data === undefined && list.error === undefined ? <Muted>{t('tx.common.loading')}</Muted> : null}
        {list.error === undefined ? null : <ErrorNote message={list.error} />}
        {list.data !== undefined && rows.length === 0 ? <Muted>{t('tx.pair.none')}</Muted> : null}
        <ul className="vl-list">
          {rows.map((p) => {
            const stateText = STATE_TEXT[p.state];
            const verified = verifiedDomainOf(list.data, p.id);
            const typed = theirDomain[p.id] ?? '';
            const byDomain = lookup && typed.trim() !== '';
            return (
              <li className="vl-item" key={p.id}>
                <div className="vl-row">
                  <strong id={`vl-partner-${p.id}`}>{shown(p)}</strong>
                  {p.state === 'active' ? <span>{t('tx.pair.active', { partner: shown(p) })}</span> : null}
                  {stateText === undefined ? null : <span className="vl-muted">{t(stateText)}</span>}
                </div>
                <Fingerprint label={t('tx.pair.theirs')} value={p.fingerprint} />
                <PartnerNameForm partner={p.id} name={p.name} onSaved={list.reload} />
                {verified === undefined ? null : <Muted>{checkedLine(verified)}</Muted>}
                {p.state === 'active' ? (
                  <div>
                    <BudgetMeter title={t('tx.pair.budget')} spent={p.budget.spentBits} budget={p.budget.budgetBits} />
                    <TrackRecord partner={p.id} />
                  </div>
                ) : p.state === 'pending' ? (
                  <div>
                    {lookup ? (
                      <div>
                        <Field label={t('tx.pair.domain.their')}>
                          <input
                            type="text"
                            value={typed}
                            autoComplete="off"
                            onChange={(e) => { setTheirDomain({ ...theirDomain, [p.id]: e.target.value }); }}
                          />
                        </Field>
                        <Muted>{t('tx.pair.domain.their.hint')}</Muted>
                        <Muted>{byDomain ? skipLine(typed) : t('tx.pair.domain.fallback')}</Muted>
                      </div>
                    ) : null}
                    <Button
                      isDisabled={busy}
                      aria-describedby={`vl-partner-${p.id}`}
                      onClick={() => {
                        void run(async () => {
                          remember(await forgeInvoke('partner.confirm', byDomain ? { partner: p.id, domain: typed.trim() } : { partner: p.id }));
                        }, typed);
                      }}
                    >
                      {byDomain ? t('tx.pair.domain.confirm') : t('tx.pair.confirm')}
                    </Button>
                  </div>
                ) : null}
                {p.state === 'suspended' || p.fingerprint === list.data?.fingerprint ? null : (
                  <div>
                    {removing === p.id ? <Muted>{t('tx.pair.remove.confirm')}</Muted> : null}
                    <Button
                      isDisabled={busy}
                      aria-describedby={`vl-partner-${p.id}`}
                      onClick={() => {
                        if (removing !== p.id) {
                          setRemoving(p.id);
                          return;
                        }
                        void run(async () => {
                          remember(await forgeInvoke('partner.remove', { partner: p.id }));
                          setRemoving(undefined);
                        });
                      }}
                    >
                      {t('tx.pair.remove')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </Titled>
  );
}
