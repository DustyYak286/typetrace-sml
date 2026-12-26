/**
 * The hole search re-checks as few programs as it can: no edit inside a hole that
 * leaves the error, and no program twice in one explanation run. What it finds is the
 * same as re-checking every candidate (the benchmark tests hold the results).
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../packages/engine/src/check/index.js';
import { explainClashes } from '../../packages/engine/src/explain/index.js';
import { HOLE } from '../../packages/engine/src/explain/holes.js';
import { recheckWith, type Recheck } from '../../packages/engine/src/explain/recheck.js';
import { inputOf } from './helpers.js';

function explainCounting(src: string) {
  const sources: string[] = [];
  const engine = recheckWith(check);
  const recheck: Recheck = {
    checkAll(ss) {
      sources.push(...ss);
      return engine.checkAll(ss);
    },
  };
  const r = check(src, { explain: false });
  const diagnostics = explainClashes(inputOf(src, r), { recheck });
  return { diagnostics, sources };
}

describe('the hole search', () => {
  it('does not re-check edits inside a hole that leaves the error', () => {
    const src = 'fun g (s : string) = s ^ "!"\nfun h () = g 5';
    const { diagnostics, sources } = explainCounting(src);
    // A hole for g's whole body leaves `g 5` wrong (s is still a string), so no edit in
    // the body can help, and none is tried.
    expect(sources).toContain(src.replace('s ^ "!"', HOLE));
    expect(sources).not.toContain(src.replace('= s ^', `= ${HOLE} ^`));
    const [d] = diagnostics;
    expect(src.slice(d!.suspects[0]!.span.start, d!.suspects[0]!.span.end)).toBe('5');
  });

  it('re-checks each edited program once, across the errors of a program', () => {
    const src = 'fun f (x : int) = if x then x ^ "a" else 0';
    const { diagnostics, sources } = explainCounting(src);
    expect(diagnostics.length).toBeGreaterThan(1);
    expect(new Set(sources).size).toBe(sources.length);
  });
});
