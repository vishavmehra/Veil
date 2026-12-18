// The global Veil page: the Inspector, pairing, policy, verified dates, and the statement of what Veil does and does
// not prove. One tab shows at a time. The Inspector (the page everyone lands on) is in the first download; every other
// tab is its own chunk and downloads when it is first opened (perf-bundles: the Schedule and Demo tabs carry the
// largest code in the page, and nothing in them is needed to paint the Inspector).
// VERIFY IN FORGE (U row proposed in docs/plans/agent-notes/perf-bundles.md): the frame serves the lazy chunks from the
// entry script's folder and its content security policy lets `import()` load them. Seen working in headless Chrome under
// a nested path; not yet seen on the Forge CDN. If it fails, only the lazy tabs are affected: make them static
// imports again (the `lazy(...)` lines below).
import { lazy, Suspense, useRef, useState } from 'react';
import type { ComponentType, KeyboardEvent } from 'react';
import { nextTabIndex } from '../shared/a11y';
import { t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import type { DemoTarget } from '../shared/demo';
import { Button, Loading, Page } from '../shared/ui';
import { InspectorTab } from './InspectorTab';
import { ProvesTab } from './ProvesTab';

type TabView = ComponentType<{ onOpen: (tab: DemoTarget) => void }>;

const TABS = [
  { id: 'inspector', label: 'tx.nav.inspector', view: InspectorTab },
  { id: 'history', label: 'tx.nav.history', view: lazy(async () => ({ default: (await import('./HistoryTab')).HistoryTab })) },
  { id: 'partners', label: 'tx.nav.partners', view: lazy(async () => ({ default: (await import('./PartnersTab')).PartnersTab })) },
  { id: 'policy', label: 'tx.nav.policy', view: lazy(async () => ({ default: (await import('./PolicyTab')).PolicyTab })) },
  { id: 'agentgate', label: 'tx.nav.agentgate', view: lazy(async () => ({ default: (await import('./AgentGateTab')).AgentGateTab })) },
  { id: 'schedule', label: 'tx.nav.schedule', view: lazy(async () => ({ default: (await import('./ScheduleTab')).ScheduleTab })) },
  { id: 'process', label: 'tx.nav.process', view: lazy(async () => ({ default: (await import('./ProcessTab')).ProcessTab })) },
  { id: 'proves', label: 'tx.nav.proves', view: ProvesTab },
  { id: 'demo', label: 'tx.nav.demo', view: lazy(async () => ({ default: (await import('./DemoTab')).DemoTab })) },
] as const satisfies readonly { id: string; label: CopyId; view: TabView }[];

type TabId = (typeof TABS)[number]['id'];

export function VeilApp() {
  const [tab, setTab] = useState<TabId>('inspector');
  const active = TABS.find((x) => x.id === tab) ?? TABS[0];
  const View = active.view;
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  // Arrows, Home and End move between tabs, as in the standard tab pattern. Focus goes with the selection: the tab that
  // is selected is the one in the tab order, so focus left behind on the old one would be a dead end.
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const to = nextTabIndex(TABS.length, TABS.findIndex((x) => x.id === tab), e.key);
    const next = to === undefined ? undefined : TABS[to];
    if (to === undefined || next === undefined) return;
    e.preventDefault();
    setTab(next.id);
    buttons.current[to]?.focus();
  };

  return (
    <Page title={t('tx.veil.title')} aside={<Button onClick={() => { setTab('demo'); }}>{t('tx.demo.start')}</Button>}>
      <div className="vl-tabs" role="tablist" aria-label={t('tx.a11y.tabs')} onKeyDown={onKey}>
        {TABS.map((x, i) => (
          <button
            key={x.id}
            ref={(el) => { buttons.current[i] = el; }}
            type="button"
            role="tab"
            id={`tab-${x.id}`}
            aria-selected={x.id === tab}
            aria-controls={`panel-${x.id}`}
            tabIndex={x.id === tab ? 0 : -1}
            className="vl-tab"
            onClick={() => { setTab(x.id); }}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${active.id}`} aria-labelledby={`tab-${active.id}`}>
        <Suspense fallback={<Loading />}>
          <View onOpen={setTab} />
        </Suspense>
      </div>
    </Page>
  );
}
