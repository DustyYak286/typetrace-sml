/**
 * Runs the checker in a Web Worker, debounced, so typing never waits for it.
 * Only the newest request's answer is used. A check that runs too long is
 * stopped (the worker is replaced) and reported instead of freezing the page.
 */
import { useEffect, useRef, useState } from 'react';
import type { RunOutcome } from '../engine/run';
import type { CheckRequest, CheckResponse } from '../engine/worker';

export interface CheckerState {
  /** The latest outcome, for `checkedSource`. Null before the first answer. */
  readonly outcome: RunOutcome | null;
  /** The source text the outcome belongs to. */
  readonly checkedSource: string | null;
  /** True while the shown outcome is older than the text in the editor. */
  readonly pending: boolean;
}

const DEBOUNCE_MS = 250;
const TIMEOUT_MS = 8000;

function makeWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

export function useChecker(source: string): CheckerState {
  const [state, setState] = useState<CheckerState>({
    outcome: null,
    checkedSource: null,
    pending: true,
  });
  /** undefined: not created yet; null: workers unavailable, run on the page. */
  const worker = useRef<Worker | null | undefined>(undefined);
  const latest = useRef({ id: 0, source });
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const first = useRef(true);

  useEffect(
    () => () => {
      clearTimeout(watchdog.current);
      worker.current?.terminate();
      worker.current = undefined;
    },
    [],
  );

  useEffect(() => {
    const id = latest.current.id + 1;
    latest.current = { id, source };
    setState((s) => (s.checkedSource === source ? s : { ...s, pending: true }));

    const accept = (r: CheckResponse) => {
      if (r.id !== latest.current.id) return;
      clearTimeout(watchdog.current);
      setState({ outcome: r.outcome, checkedSource: r.source, pending: false });
    };

    const ensureWorker = (): Worker | null => {
      if (worker.current !== undefined) return worker.current;
      const w = makeWorker();
      if (w) {
        w.onmessage = (e: MessageEvent<CheckResponse>) => accept(e.data);
        w.onerror = (e) => {
          e.preventDefault();
          accept({
            ...latest.current,
            outcome: { kind: 'crash', message: e.message || 'The checker stopped unexpectedly.' },
          });
        };
      }
      worker.current = w;
      return w;
    };

    const send = () => {
      const w = ensureWorker();
      if (!w) {
        // No worker support: run on the page (still debounced). Loaded on demand so
        // the engine is not downloaded twice when workers work.
        void import('../engine/run').then(({ run }) =>
          accept({ id, source, outcome: run(source) }),
        );
        return;
      }
      w.postMessage({ id, source } satisfies CheckRequest);
      clearTimeout(watchdog.current);
      watchdog.current = setTimeout(() => {
        if (id !== latest.current.id) return;
        w.terminate();
        worker.current = undefined;
        accept({
          id,
          source,
          outcome: {
            kind: 'crash',
            message:
              'The checker took too long on this program and was stopped. Try a smaller piece of code.',
          },
        });
      }, TIMEOUT_MS);
    };

    const delay = first.current ? 0 : DEBOUNCE_MS;
    first.current = false;
    const timer = setTimeout(send, delay);
    return () => clearTimeout(timer);
  }, [source]);

  return state;
}
