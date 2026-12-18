// Track record for one partner (roadmap P1 item 6): how its verified dates compare with when your own tickets were
// resolved. Read-only, built from rows this site already holds and the user's own tickets; nothing is sent.
import type { OrgId } from '@veil/core';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { usePoll } from '../shared/hooks';
import { forgeReadTicket } from '../shared/ticket-read';
import { loadTrackRecord } from '../shared/track-record';
import { trackNotes, trackRowText, trackSummaryText } from '../shared/track-record-text';
import { ErrorNote, Muted } from '../shared/ui';

const POLL_MS = 60_000;
const SHOWN = 5; // newest dates listed; the counts above them cover all

export function TrackRecord(props: { partner: OrgId }) {
  const record = usePoll(
    () => loadTrackRecord(forgeInvoke, forgeReadTicket, props.partner, Date.now()),
    POLL_MS,
    [props.partner],
  );
  const rec = record.data;

  return (
    <div>
      <p><strong>{t('tx.track.title')}</strong></p>
      {record.error === undefined ? null : <ErrorNote message={t('tx.track.error', { reason: record.error })} />}
      {rec === undefined ? null : rec.results.length === 0 ? (
        <Muted>{t('tx.track.none')}</Muted>
      ) : (
        <div>
          <p role="status">{trackSummaryText(rec)}</p>
          <ul className="vl-list">
            {rec.results.slice(0, SHOWN).map((r) => (
              <li key={`${r.bound.milestoneRef}:${r.bound.verifiedAt}`}>{trackRowText(r)}</li>
            ))}
          </ul>
          {trackNotes(rec).map((note) => (
            <Muted key={note}>{note}</Muted>
          ))}
        </div>
      )}
    </div>
  );
}
