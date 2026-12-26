/**
 * Web Worker that runs the checker, so a slow check never blocks typing.
 * Protocol: { id, source } in, { id, source, outcome } out.
 */
import { run, type RunOutcome } from './run';

export interface CheckRequest {
  readonly id: number;
  readonly source: string;
}

export interface CheckResponse {
  readonly id: number;
  readonly source: string;
  readonly outcome: RunOutcome;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<CheckRequest>) => void) | null;
  postMessage: (msg: CheckResponse) => void;
};

ctx.onmessage = (e) => {
  const { id, source } = e.data;
  const outcome = run(source);
  try {
    ctx.postMessage({ id, source, outcome });
  } catch (err) {
    // A result that cannot be copied to the page (should not happen with plain data).
    ctx.postMessage({
      id,
      source,
      outcome: { kind: 'crash', message: `Could not send the result: ${String(err)}` },
    });
  }
};
