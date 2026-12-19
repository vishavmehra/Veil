// The partners this site has paired with, for any screen that offers one: the Veil page's pickers and the issue panel.
// `partner.list` is the record; the browser also remembers the list (static/shared/store.ts) so a screen has something to
// show before the backend answers and when it cannot. Live check 2026-12-19: the issue panel read only the browser's copy,
// so in a fresh browser on a paired site it said "No partner connected yet" until the Veil page had been opened (B-18).
import { useEffect, useState } from 'react';
import { forgeInvoke } from './bridge';
import { knownPartners, rememberPartner } from './store';
import type { KnownPartner } from './store';

export function usePartners(): { partners: KnownPartner[]; refresh: () => void } {
  const [partners, setPartners] = useState<KnownPartner[]>(() => knownPartners());
  useEffect(() => {
    let alive = true;
    // Loaded after first paint: the issue panel's first download has no room for it (scripts/check-bundles.mjs).
    // The backend's list is the record. It is shown as it came, so a frame that cannot keep `localStorage` still lists its
    // partners; remembering it is only so the next screen has something to show before the backend answers.
    import('./site-reads')
      .then(async (m) => m.partnersFrom(await m.loadPartnerList(forgeInvoke), knownPartners()))
      .then(
        (merged) => {
          for (const p of merged) rememberPartner(p);
          if (alive) setPartners(merged);
        },
        () => {
          /* outside Forge, the backend unreachable or the chunk not loaded: the remembered list stands, the id field works */
        },
      );
    return () => {
      alive = false;
    };
  }, []);
  return { partners, refresh: () => { setPartners(knownPartners()); } };
}
