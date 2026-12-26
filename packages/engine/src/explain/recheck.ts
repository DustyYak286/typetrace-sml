/**
 * Re-checking edited programs. Blame and fix verification both work by
 * changing the program a little and type checking it again; this module
 * hides how the re-check happens (normally the engine's own `check` with
 * explanation and tracing turned off; tests can plug in SML/NJ).
 */
import type { Span } from '../contracts/span.js';
import type { CheckResult } from '../contracts/result.js';
import { withoutFixes } from './warnings.js';

export interface RecheckResult {
  /** Spans (in the edited source) of every error: syntax, unbound names, type errors. */
  readonly errors: readonly Span[];
}

export interface Recheck {
  /** Check each program; results in the same order. */
  checkAll(sources: readonly string[]): RecheckResult[];
}

export interface TextEditLike {
  readonly span: Span;
  readonly newText: string;
}

/** Apply non-overlapping edits to a source string. */
export function applyEdits(source: string, edits: readonly TextEditLike[]): string {
  const sorted = [...edits].sort((a, b) => b.span.start - a.span.start);
  let out = source;
  for (const e of sorted) out = out.slice(0, e.span.start) + e.newText + out.slice(e.span.end);
  return out;
}

/** Where a span of the original source ends up after the edits (null if an edit overlaps it). */
export function mapSpan(span: Span, edits: readonly TextEditLike[]): Span | null {
  let start = span.start;
  let end = span.end;
  for (const e of edits) {
    const delta = e.newText.length - (e.span.end - e.span.start);
    if (e.span.end <= span.start) {
      start += delta;
      end += delta;
    } else if (e.span.start >= span.end) {
      // after: no shift
    } else if (e.span.start >= span.start && e.span.end <= span.end) {
      end += delta; // inside: the span grows or shrinks
    } else return null;
  }
  return { start, end };
}

/** The error spans of a CheckResult (what a re-check reports). */
export function errorsOf(r: CheckResult): Span[] {
  const out: Span[] = [];
  for (const d of r.parse.diagnostics) if (d.severity === 'error') out.push(d.span);
  for (const d of r.diagnostics) if (d.severity === 'error' && d.phase !== 'type') out.push(d.span);
  const byId = new Map(r.constraints.map((c) => [c.id, c]));
  for (const clash of r.clashes) {
    if ('constraint' in clash) {
      const c = byId.get(clash.constraint);
      if (c) out.push(c.prov.span);
    } else {
      const d = r.diagnostics.find((x) => x.severity === 'error' && x.phase === 'type');
      if (d) out.push(d.span);
    }
  }
  // Type-error diagnostics not tied to a clash (inference may report some directly).
  if (r.clashes.length === 0)
    for (const d of r.diagnostics)
      if (d.severity === 'error' && d.phase === 'type') out.push(d.span);
  return out;
}

/** A Recheck backed by a `check` function. */
export function recheckWith(
  check: (source: string, options: { explain: false; trace: false }) => CheckResult,
): Recheck {
  return {
    checkAll(sources) {
      return sources.map((s) => {
        try {
          return {
            errors: errorsOf(withoutFixes(() => check(s, { explain: false, trace: false }))),
          };
        } catch {
          // A crash counts as an error at the start, so the edit is never trusted.
          return { errors: [{ start: 0, end: 0 }] };
        }
      });
    },
  };
}
