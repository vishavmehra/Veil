// The one browser door to the platform's licence (P2 Marketplace billing; docs/plans/p2-marketplace-billing.md §3, §5).
// The licence comes from `view.getContext()`. This is ADVISORY: the browser is the user's, so the context could be
// altered. It only keeps a screen from offering a button the backend would refuse. The backend reads the platform's own
// copy (src/store/licence.ts) and is the only enforcement; when it refuses, the browser shows the same notice
// (`lockedFeatureOf`). What a licence means is the pure policy in packages/core, shared with the backend.
//
// What the Forge docs say (read 2026-12-18; "view" bridge reference): `view.getContext()` returns `license?: LicenseDetails`
// (`active`, `isEvaluation`, `trialEndDate`, ...), "only present for paid apps in the production environment" and `undefined`
// for free apps, apps not listed on the Marketplace, and development and staging environments, so an absent licence is read
// as "none reported", which stays unlocked. The same page warns the bridge context is not safe to authorise with. The documented
// type has no `capabilitySet`; it is read without the type here, and an edition is never required.
// VERIFY IN FORGE (P2 billing; U-21): not seen on a real site.
import { LICENCE_GATING_ENABLED, UNKNOWN_LICENCE, allows, featureOfMessage, licenceFrom } from '@veil/core';
import type { Feature, Licence } from '@veil/core';
import { view } from '@forge/bridge';
import { useEffect, useState } from 'react';

/** The licence from the frame's context. `unknown` outside Forge or when the context has none. */
export async function readLicence(): Promise<Licence> {
  try {
    const ctx: unknown = await view.getContext();
    const license = typeof ctx === 'object' && ctx !== null ? (ctx as { license?: unknown }).license : undefined;
    return licenceFrom(license);
  } catch {
    return UNKNOWN_LICENCE; // outside Forge (local preview): nothing to bill, nothing locked
  }
}

/**
 * The licence for this frame. Starts `unknown` (unlocked) and settles once the context has been read, so with the switch
 * on a locked site sees the full screen for the moment the read takes. With the switch off nothing can change.
 */
export function useLicence(): Licence {
  const [licence, setLicence] = useState<Licence>(UNKNOWN_LICENCE);
  useEffect(() => {
    let alive = true;
    void readLicence().then((l) => {
      if (alive) setLicence(l);
    });
    return () => {
      alive = false;
    };
  }, []);
  return licence;
}

/** Whether a screen should show the paid-plan notice instead of `feature`. Never true with the switch off. */
export const isLocked = (feature: Feature, licence: Licence, gatingOn: boolean = LICENCE_GATING_ENABLED): boolean =>
  !allows(feature, licence, gatingOn);

/** The feature a backend refusal names, or undefined if `error` is anything else. */
export function lockedFeatureOf(error: unknown): Feature | undefined {
  if (typeof error === 'string') return featureOfMessage(error);
  return error instanceof Error ? featureOfMessage(error.message) : undefined;
}
