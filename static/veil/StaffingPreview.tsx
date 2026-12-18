// The "with staffing" card on the supplier's Schedule tab (roadmap P1 item 3). Reads the plan, counts one person doing one
// task at a time, shows the result. Local to this device: the figure is not sent (with BOUND_CIRCUIT 'staffed' the dates
// this site sends are made from it, and only their step leaves). The words and the figure come from shared/staffing-preview
// and copy.ts.
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { previewStaffing, staffingLines } from '../shared/staffing-preview';
import type { StaffingPreview as Preview } from '../shared/staffing-preview';
import { Button, Card, Muted } from '../shared/ui';

export function StaffingPreview(props: { milestone: string }) {
  const milestone = props.milestone.trim();
  const [busy, setBusy] = useState(false);
  // Remembers which milestone the figure is for, so editing the box never leaves a figure under the wrong key.
  const [shown, setShown] = useState<{ milestone: string; preview: Preview } | undefined>(undefined);

  async function show(): Promise<void> {
    setBusy(true);
    const preview = await previewStaffing(forgeInvoke, milestone);
    setShown({ milestone, preview });
    setBusy(false);
  }

  const lines = shown === undefined || shown.milestone !== milestone ? [] : staffingLines(shown.preview);
  return (
    <Card title={t('tx.staff.title')} id="sch-staffing">
      <Muted>{t('tx.staff.intro')}</Muted>
      <Button isDisabled={busy || milestone === ''} onClick={() => { void show(); }}>
        {t('tx.staff.button')}
      </Button>
      <div role="status">
        {lines.map((line, i) => (
          <p key={line}>{i === 0 ? <strong>{line}</strong> : line}</p>
        ))}
      </div>
    </Card>
  );
}
