// Small React hooks shared by the three bundles.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { POLL_BACKOFF_MAX_MS, POLL_IDLE_PAUSE_MS, POLL_WAKE_AFTER_MS } from '../../packages/core/src/config';
import { freshIds } from './a11y';
import { readFrameContext } from './bridge';
import type { Engine } from './engine';

/** Re-render when the engine's state changes. */
export function useEngine(engine: Engine): number {
  return useSyncExternalStore(engine.subscribe, engine.version, engine.version); // the third: the snapshot a first paint to text uses
}

export interface Polled<T> {
  data: T | undefined;
  error: string | undefined;
  reload: () => void;
}

/** The wait before the next poll: `base` again when the answer changed, otherwise doubled, never above the cap. */
export function nextPollDelay(current: number, base: number, changed: boolean): number {
  return changed ? base : Math.min(current * 2, Math.max(base, POLL_BACKOFF_MAX_MS));
}

/** Input that counts as someone using the frame: it ends an idle pause and can bring the next load forward. */
const WAKE_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'focus'] as const;

/**
 * The loop behind `usePoll`, without React, so a test can drive it on fake timers. Loads at once, then again after
 * `intervalMs`, one request at a time, while the page is visible. Returns the function that stops it.
 *
 * Each poll is a resolver call and Forge key-value reads, which are billed. So an answer equal to the last one doubles the
 * wait (up to POLL_BACKOFF_MAX_MS) and a new answer resets it; while the page is hidden, or after POLL_IDLE_PAUSE_MS with no
 * input in the frame, polling stops. Someone arriving (the page shown, the frame focused, a pointer or key) loads at once
 * and restarts the backoff, or, if the last load started less than max(intervalMs, POLL_WAKE_AFTER_MS) ago, as soon as that
 * much time has passed (live check 3, N2: it was dropped, and the next load waited out the backoff). Steady input loads no
 * faster than that, and a frame nobody touches polls as before (live check 2, bug 3).
 */
export function startPoll<T>(
  getLoad: () => (() => Promise<T>) | null,
  intervalMs: number,
  on: { data: (value: T) => void; error: (message: string | undefined) => void },
): () => void {
  let alive = true;
  let busy = false;
  let paused = false;
  let timer: number | undefined;
  let delay = intervalMs;
  let last: string | undefined;
  let lastInput = Date.now();
  let lastStart = -Infinity;
  let due = Infinity; // when the pending timer fires
  let wantBy = Infinity; // someone arrived: load no later than this
  const schedule = (): void => {
    if (!alive) return;
    const now = Date.now();
    due = Math.min(now + delay, wantBy);
    timer = window.setTimeout(run, due - now);
  };
  const run = (): void => {
    timer = undefined;
    due = Infinity;
    const fn = getLoad();
    if (!alive || fn === null || busy) return;
    if (document.hidden || Date.now() - lastInput > POLL_IDLE_PAUSE_MS) {
      paused = true;
      return;
    }
    if (Date.now() >= wantBy) delay = intervalMs; // the load someone asked for restarts the backoff
    wantBy = Infinity;
    busy = true;
    lastStart = Date.now();
    fn().then(
      (value) => {
        busy = false;
        if (!alive) return;
        const text = JSON.stringify(value);
        delay = nextPollDelay(delay, intervalMs, text !== last);
        if (text !== last) on.data(value);
        last = text;
        on.error(undefined);
        schedule();
      },
      (e: unknown) => {
        busy = false;
        if (!alive) return;
        on.error(e instanceof Error ? e.message : String(e));
        delay = nextPollDelay(delay, intervalMs, false);
        schedule();
      },
    );
  };
  const wake = (): void => {
    const now = Date.now();
    lastInput = now;
    if (document.hidden) return;
    wantBy = paused ? now : lastStart + Math.max(intervalMs, POLL_WAKE_AFTER_MS);
    paused = false;
    if (busy || due <= wantBy) return; // the load under way, or the one already set, comes soon enough
    window.clearTimeout(timer);
    if (wantBy <= now) run();
    else schedule();
  };
  for (const name of WAKE_EVENTS) window.addEventListener(name, wake, { passive: true });
  document.addEventListener('visibilitychange', wake);
  run();
  return () => {
    alive = false;
    if (timer !== undefined) window.clearTimeout(timer);
    for (const name of WAKE_EVENTS) window.removeEventListener(name, wake);
    document.removeEventListener('visibilitychange', wake);
  };
}

/**
 * `startPoll` for a component. `load` may close over props: pass the values it depends on in `deps` so a change reloads
 * immediately. A null `load` pauses it. `reload` always loads at once.
 */
export function usePoll<T>(load: (() => Promise<T>) | null, intervalMs: number, deps: readonly unknown[]): Polled<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (loadRef.current === null) return;
    return startPoll(() => loadRef.current, intervalMs, { data: setData, error: setError });
    // `deps` is the caller's list; `load` itself is read through the ref, so only its on/off state is a dependency.
  }, [intervalMs, tick, load === null, ...deps]);

  return { data, error, reload: useCallback(() => { setTick((n) => n + 1); }, []) };
}

/** The key of the issue or request this frame is open on; the caller may supply one (the guided demo does). */
export function useTicketKey(given?: string): { key: string | undefined; setKey: (k: string) => void; loading: boolean } {
  const [key, setKey] = useState<string | undefined>(given);
  const [loading, setLoading] = useState(given === undefined);
  useEffect(() => {
    if (given !== undefined) {
      setKey(given);
      setLoading(false);
      return;
    }
    let alive = true;
    void readFrameContext().then((ctx) => {
      if (!alive) return;
      setKey(ctx.key);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [given]);
  return { key, setKey, loading };
}

/**
 * How many times `value` has changed since this component first rendered. 0 on first paint, so a micro-interaction
 * keyed on it plays when something changes and not when a screen loads. Presentational only: nothing reads it back.
 */
export function useChangeCount(value: unknown): number {
  const [seen, setSeen] = useState(value);
  const [count, setCount] = useState(0);
  if (!Object.is(seen, value)) {
    setSeen(value);
    setCount(count + 1);
  }
  return count;
}

/**
 * A message for `LiveRegion`, and the function that sets it. Saying the same words twice in a row still reaches a screen
 * reader: the text alternates with a trailing no-break space, so the region's content really changes.
 */
export function useAnnouncer(): [message: string, say: (text: string) => void] {
  const [state, setState] = useState({ text: '', n: 0 });
  const say = useCallback((text: string) => { setState((s) => ({ text, n: s.n + 1 })); }, []);
  return [state.n % 2 === 0 ? state.text : `${state.text}\u00a0`, say];
}

/**
 * Calls `onFresh` with the items that appear in `items` after the first list arrived (a poll result, say). The first list
 * only seeds what is known, so a screen that opens on twenty old answers does not read them all aloud.
 */
export function useOnFresh<T>(items: readonly T[] | undefined, idOf: (item: T) => string, onFresh: (fresh: T[]) => void): void {
  const seen = useRef<Set<string> | undefined>(undefined);
  const latest = useRef({ idOf, onFresh });
  latest.current = { idOf, onFresh };
  useEffect(() => {
    if (items === undefined) return;
    const result = freshIds(seen.current, items.map(latest.current.idOf));
    seen.current = result.seen;
    if (result.fresh.length === 0) return;
    const fresh = new Set(result.fresh);
    latest.current.onFresh(items.filter((item) => fresh.has(latest.current.idOf(item))));
  }, [items]);
}

/** `value` once it has stopped changing for `ms`. Used so a live region does not speak every keystroke. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => { setSettled(value); }, ms);
    return () => { window.clearTimeout(id); };
  }, [value, ms]);
  return settled;
}
