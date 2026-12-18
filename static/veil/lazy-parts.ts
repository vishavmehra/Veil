// The parts of the Inspector that its first paint does not need (perf-budget-2): the detail drawer of one crossing, which
// brings the question parser, the type checker and the answer formatter, and the transcript panel, which brings the hash
// and the chain check. Each is fetched when it is first drawn: a row opened, or a ticket typed.
// VERIFY IN FORGE: the same unknown as the lazy tabs in VeilApp.tsx: the frame serves these chunks from the entry script's
// folder and its content security policy lets `import()` load them. If not, make these two static imports again.
import { lazy } from 'react';

export const InspectorDrawer = lazy(async () => ({ default: (await import('./InspectorDrawer')).InspectorDrawer }));
export const TranscriptPanel = lazy(async () => ({ default: (await import('../shared/TranscriptPanel')).TranscriptPanel }));
