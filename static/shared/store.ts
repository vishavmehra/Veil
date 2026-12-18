// Small per-browser memory: which partners this browser has set up, and the text of the questions it sent.
// Neither is file content (I-1): partner ids and question text only. The partner list is a stopgap for a resolver the
// P0 table does not have (`partner.list`); the sent text only fills the "waiting" list, since `answers.list` now
// carries the text of every answered question.
// VERIFY IN FORGE: `localStorage` inside the Custom UI frame. If it is blocked, everything here quietly does nothing.
import type { OrgId, Partner } from '@veil/core';

export interface KnownPartner {
  id: OrgId;
  name: string;
  state: Partner['state'] | 'unknown';
}

export interface SentProbe {
  id: string;
  text: string;
  schemaId: string;
}

const PARTNERS_KEY = 'veil:partners';
const SENT_KEY = (scope: string): string => `veil:sent:${scope}`;
const DEMO_KEY = 'veil:demo';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* blocked or full: the screens work without it */
  }
}

export const knownPartners = (): KnownPartner[] => read<KnownPartner[]>(PARTNERS_KEY, []);

export function rememberPartner(partner: KnownPartner): void {
  const others = knownPartners().filter((p) => p.id !== partner.id);
  write(PARTNERS_KEY, [...others, { id: partner.id, name: partner.name, state: partner.state }]);
}

export function rememberPartnerId(id: OrgId): void {
  if (!knownPartners().some((p) => p.id === id)) rememberPartner({ id, name: '', state: 'unknown' });
}

export const sentProbes = (scope: string): SentProbe[] => read<SentProbe[]>(SENT_KEY(scope), []);

export function rememberSent(scope: string, probe: SentProbe): void {
  write(SENT_KEY(scope), [...sentProbes(scope).filter((p) => p.id !== probe.id), probe]);
}

export const isDemo = (): boolean => read<boolean>(DEMO_KEY, false);
export const setDemo = (on: boolean): void => {
  write(DEMO_KEY, on);
};

// Which run of the guided demo this browser is on and which steps were clicked. Ids and counts only. The tab unmounts
// when another page is opened, so this is what lets the person come back to the step they were on.
const DEMO_RUN_KEY = 'veil:demo:run';
export const readDemoRun = (): unknown => read<unknown>(DEMO_RUN_KEY, undefined);
export const writeDemoRun = (run: { round: number; marks: readonly string[] }): void => {
  write(DEMO_RUN_KEY, run);
};
