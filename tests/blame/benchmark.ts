/**
 * Runs the blame benchmark: for each case, explain the first type error and
 * check whether the top-ranked suspect is the real bug.
 *
 * A suspect hits the bug when it lies inside the bug's span, or when the two
 * spans overlap by at least half of their union (so `add 1 2` for the bug
 * `add 1 2` hits, and `add` alone hits too, but the whole function body does
 * not hit the bug `5`).
 *
 * Two modes:
 *  - engine: `check` produces constraints and clashes; the full explainer runs
 *    and re-checks edits with the engine itself.
 *  - smlnj: before the engine exists, SML/NJ locates the error and re-checks
 *    the edits; only the counterfactual part of blame runs (no evidence).
 */
import { TypeNamer } from '../../packages/engine/src/types/print.js';
import { check, NotImplementedError, parse } from '../../packages/engine/src/index.js';
import type { Diagnostic, Suspect } from '../../packages/engine/src/contracts/diagnostics.js';
import type { Span } from '../../packages/engine/src/contracts/span.js';
import { emptyEnv } from '../../packages/engine/src/contracts/env.js';
import { explainClashes, recheckWith } from '../../packages/engine/src/explain/index.js';
import { ExplainContext } from '../../packages/engine/src/explain/context.js';
import { blame } from '../../packages/engine/src/explain/blame.js';
import { applyEdits, type Recheck } from '../../packages/engine/src/explain/recheck.js';
import type { BlameCase } from './cases.js';
import { inputOf } from './helpers.js';
import { smlnjMessages, smlnjRecheck } from './smlnj-recheck.js';

export type Mode = 'engine' | 'smlnj';

export interface CaseResult {
  readonly name: string;
  readonly mistake: string;
  readonly bugText: string;
  readonly code: string | null;
  readonly suspects: readonly { text: string; score: number; hit: boolean }[];
  readonly top1: boolean;
  readonly top3: boolean;
  /** A verified fix produces exactly the intended program (ignoring spaces and parentheses). */
  readonly intendedFix: boolean;
  readonly fixes: readonly string[];
  readonly error: string | null;
}

export interface Summary {
  readonly mode: Mode;
  readonly cases: number;
  readonly top1: number;
  readonly top3: number;
  readonly intendedFix: number;
  readonly other: number;
  readonly results: readonly CaseResult[];
}

export function hits(s: Span, bug: Span): boolean {
  const inter = Math.min(s.end, bug.end) - Math.max(s.start, bug.start);
  if (inter <= 0) return s.start === s.end && s.start >= bug.start && s.start < bug.end;
  if (s.start >= bug.start && s.end <= bug.end) return true;
  const union = Math.max(s.end, bug.end) - Math.min(s.start, bug.start);
  return inter / union >= 0.5;
}

const squash = (s: string) => s.replace(/[\s()]/g, '');

export function engineAvailable(): boolean {
  try {
    check('val x = 1');
    return true;
  } catch (e) {
    return !(e instanceof NotImplementedError);
  }
}

export function runBenchmark(cases: readonly BlameCase[], mode: Mode): Summary {
  const results = mode === 'engine' ? cases.map(runEngine) : runSmlnj(cases);
  const n = results.length || 1;
  const pct = (k: number) => Math.round((k / n) * 1000) / 10;
  return {
    mode,
    cases: results.length,
    top1: pct(results.filter((r) => r.top1).length),
    top3: pct(results.filter((r) => r.top3).length),
    intendedFix: pct(results.filter((r) => r.intendedFix).length),
    other: results.filter((r) => r.code === 'OTHER').length,
    results,
  };
}

function summarize(
  c: BlameCase,
  d: Pick<Diagnostic, 'suspects' | 'fixes'> & { code: string | null },
  error: string | null,
): CaseResult {
  const sus = d.suspects.map((s: Suspect) => ({
    text: c.source.slice(s.span.start, s.span.end),
    score: s.score,
    hit: hits(s.span, c.bug),
  }));
  const want = squash(c.fixedSource);
  return {
    name: c.name,
    mistake: c.mistake,
    bugText: c.bugText,
    code: d.code,
    suspects: sus,
    top1: sus[0]?.hit ?? false,
    top3: sus.slice(0, 3).some((s) => s.hit),
    intendedFix: d.fixes.some((f) => f.verified && squash(applyEdits(c.source, f.edits)) === want),
    fixes: d.fixes.map((f) => f.title),
    error,
  };
}

function runEngine(c: BlameCase): CaseResult {
  try {
    const r = check(c.source);
    const d = r.diagnostics.find((x) => x.severity === 'error');
    if (!d) return summarize(c, { suspects: [], fixes: [], code: null }, 'no error reported');
    return summarize(c, d, null);
  } catch (e) {
    return summarize(c, { suspects: [], fixes: [], code: null }, String(e));
  }
}

function runSmlnj(cases: readonly BlameCase[]): CaseResult[] {
  const recheck: Recheck = smlnjRecheck();
  const located = smlnjMessages(cases.map((c) => c.source));
  return cases.map((c, i) => {
    const p = parse(c.source, `${c.name}.sml`);
    const err = located[i]!.find((m) => m.severity === 'error');
    if (!p.program || !err)
      return summarize(
        c,
        { suspects: [], fixes: [], code: null },
        !p.program ? 'parse failed' : 'no error',
      );
    const ctx = new ExplainContext({
      source: c.source,
      program: p.program,
      constraints: [],
      solverLog: [],
      clashes: [],
      nodeTypes: new Map(),
      env: emptyEnv,
      traces: [],
    });
    const res = blame(
      ctx,
      new TypeNamer(),
      {
        clash: { kind: 'unresolved-flex-record', node: 0 },
        constraint: undefined,
        expected: null,
        actual: null,
        span: err.span,
      },
      { recheck },
    );
    return summarize(c, { ...res, code: null }, null);
  });
}

/** For the engine mode with another checker (tests). */
export function explainWith(source: string, recheck: Recheck): Diagnostic[] {
  const r = check(source, { explain: false });
  return explainClashes(inputOf(source, r), { recheck });
}

export { recheckWith };
