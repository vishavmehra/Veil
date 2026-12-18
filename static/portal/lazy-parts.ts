// The parts of the portal panel that are not needed to paint it (perf-budget-2): the transcript card at the foot of the page,
// and the list of cheaper forms of a question under an incoming one. The transcript brings the hash, the chain check, the
// signed-file reader and the export writers; the list brings the cheaper-form search. None of it is read before the page
// shows. Each is its own chunk, fetched as soon as the page has drawn (the list, when a question that costs bits arrives).
// VERIFY IN FORGE: the same unknown as the issue panel's lazy parts (static/panel/lazy-parts.ts, U-20): the frame serves
// the chunk from the entry script's folder and its content security policy lets `import()` load it. If not, make this a
// static import in PortalApp again; the portal then grows by about 5 kB gzip.
import { lazy } from 'react';

export const TranscriptPanel = lazy(async () => ({ default: (await import('../shared/TranscriptPanel')).TranscriptPanel }));
export const CheaperForms = lazy(async () => ({ default: (await import('./CheaperForms')).CheaperForms }));
