// "Download verified-date file" (roadmap P1 item 10, design-doc §15): the date this site verified, as the file the open verifier
// page checks with no Veil site. Made by the backend from what it stored when the date arrived (`schedule.exportDate`).
import type { OrgId } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { download } from '../shared/download';
import { VerifierLink } from '../shared/VerifierLink';
import { Button, ErrorNote, Muted } from '../shared/ui';

export function DateFileDownload(props: { partner: OrgId; proofId: string | undefined; issueKey: string }) {
  const [earlier, setEarlier] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const { partner, proofId, issueKey } = props;
  const name = issueKey.replace(/\W+/g, '-');

  async function make(): Promise<void> {
    if (proofId === undefined) return;
    setError(undefined);
    try {
      const out = await forgeInvoke('schedule.exportDate', { partner, proofId });
      download(`veil-verified-date-${name}.json`, 'application/json', JSON.stringify(out.file, null, 2));
      setEarlier(out.earlier === undefined ? undefined : JSON.stringify(out.earlier, null, 2));
    } catch (e) {
      setError(t('tx.bound.export.failed', { reason: e instanceof Error ? e.message : String(e) }));
    }
  }

  return (
    <div className="vl-row">
      <Button isDisabled={proofId === undefined} onClick={() => { void make(); }}>
        {t('tx.bound.export')}
      </Button>
      {earlier === undefined ? null : (
        <Button onClick={() => { download(`veil-earlier-history-${name}.json`, 'application/json', earlier); }}>
          {t('tx.bound.export.earlier')}
        </Button>
      )}
      <Muted>{t('tx.bound.export.note')}</Muted>
      <VerifierLink />
      {error === undefined ? null : <ErrorNote message={error} />}
    </div>
  );
}
