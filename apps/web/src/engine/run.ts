/**
 * Bridge between the UI and @typetrace/engine: one call per edit, and it
 * never throws. A failure inside the checker is a bug in TypeTrace, never in
 * the student's code, and comes back as a 'crash' outcome.
 *
 * Runs inside the Web Worker (worker.ts); also safe to call directly.
 */
import { check, type CheckResult } from '@typetrace/engine';

export type RunOutcome =
  | { readonly kind: 'result'; readonly result: CheckResult }
  | { readonly kind: 'crash'; readonly message: string };

export function run(source: string): RunOutcome {
  try {
    return { kind: 'result', result: check(source) };
  } catch (e) {
    return { kind: 'crash', message: e instanceof Error ? e.message : String(e) };
  }
}
