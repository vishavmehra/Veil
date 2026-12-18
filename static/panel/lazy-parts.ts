// The parts of the issue panel that are not needed to paint it (perf-budget-2). Each is its own chunk, fetched as soon as
// the panel has drawn: the compose aids (the English box, the "asks for less" list), the synthetic file's run, the
// demo's ready-made questions, the agent's conclusion and the sentence that reads a draft back. Together they carry the
// English-to-probe drafter, the cheaper-form search, the twin generator with the evaluator, the demo's sample pack with its
// validator and the read-back sentences; none of it is read before the screen shows. The conclusion's words (`diagnosisView`, in ../shared/diagnosis-view) are fetched by `askAgent` too, when
// the agent has stopped.
// VERIFY IN FORGE: the same unknown as the Veil page's lazy tabs (docs/plans/agent-notes/perf-bundles.md, "Open items"): the
// frame serves these chunks from the entry script's folder and its content security policy lets `import()` load them.
// If it does not, make the lazy parts below static imports in PanelApp again (and the `await import` in `askAgent` a static
// import of ../shared/diagnosis-view); the panel then grows by about 8 kB gzip.
import { lazy } from 'react';

export const EnglishBox = lazy(async () => ({ default: (await import('./ComposeAids')).EnglishBox }));
export const LessBox = lazy(async () => ({ default: (await import('./ComposeAids')).LessBox }));
// Least-disclosure request (owner approval 2026-12-18): the form the data owner asked for, in the same chunk as LessBox.
export const RequestedForm = lazy(async () => ({ default: (await import('./ComposeAids')).RequestedForm }));
export const TwinBox = lazy(async () => ({ default: (await import('./TwinBox')).TwinBox }));
export const DemoTools = lazy(async () => ({ default: (await import('./DemoTools')).DemoTools }));
export const DiagnosisBlock = lazy(async () => ({ default: (await import('./DiagnosisBlock')).DiagnosisBlock }));

const loadReadBack = (): Promise<typeof import('./ReadBackLine')> => import('./ReadBackLine');
export const ReadBackLine = lazy(async () => ({ default: (await loadReadBack()).ReadBackLine }));
/** Starts fetching the read-back line's chunk once the panel has drawn, so it is there when the first valid question is typed. */
export const prefetchReadBack = (): void => {
  void loadReadBack().catch(() => undefined);
};
