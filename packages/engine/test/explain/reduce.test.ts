/**
 * C8: explanations stay fast when errors pile up. Blame re-checks only the
 * declarations an edit can matter to (reduce.ts), and a budget for the whole
 * request bounds the rest.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';
import { ExplainContext } from '../../src/explain/context.js';
import { defaultRecheck, explainClashes, type ExplainInput } from '../../src/explain/index.js';
import { Reducer } from '../../src/explain/reduce.js';

function inputOf(source: string): ExplainInput {
  const r = check(source, { explain: false });
  return {
    source,
    program: r.parse.program!,
    constraints: r.constraints,
    solverLog: r.solverLog,
    clashes: r.clashes,
    nodeTypes: r.nodeTypes,
    env: r.env,
    traces: r.traces,
  };
}

const kept = (source: string, edited: number[], wanted: number[] = []) =>
  [...new Reducer(new ExplainContext(inputOf(source))).keep(edited, wanted)].sort((a, b) => a - b);

describe('re-checks keep the declarations an edit can matter to', () => {
  it('later uses of an edited declaration, and what those use', () => {
    const src = [
      'fun shout x = x ^ "!";', // 0
      'val unrelated = 1 + 2;', // 1
      'val greeting = "hi";', // 2
      'val a = shout greeting;', // 3
      'val b = 7;', // 4
    ].join('\n');
    expect(kept(src, [0])).toEqual([0, 2, 3]);
    expect(kept(src, [3])).toEqual([0, 2, 3]);
    expect(kept(src, [4], [1])).toEqual([1, 4]);
  });

  it('everything after an open or an infix declaration, which bind names we cannot list', () => {
    const src = [
      'structure S = struct val x = 1 end;', // 0
      'val y = 2;', // 1
      'open S;', // 2
      'infix 5 ++;', // 3
      'fun a ++ b = a + b;', // 4
      'val z = 3;', // 5
    ].join('\n');
    expect(kept(src, [5])).toEqual([0, 2, 3, 5]);
  });

  it('map error spans back to the whole program', () => {
    const src = 'val a = 1;\nfun f x = x ^ 1;\nval b = 2;\nfun g y = y + "s";';
    const r = new Reducer(new ExplainContext(inputOf(src)));
    const cut = r.cut(r.keep([3], []), []);
    const errs = check(cut.text, { explain: false }).diagnostics.filter(
      (d) => d.severity === 'error',
    );
    expect(errs).toHaveLength(1);
    // SML/NJ reports + at a type it is not defined at on the + itself.
    expect(cut.back(errs[0]!.span).start).toBe(src.indexOf('+ "s"'));
  });
});

describe('many errors in one file', () => {
  const long = Array.from({ length: 200 }, (_, i) => `fun f${i} x = x ^ 1;`).join('\n');

  it('re-check small programs, so the work grows with the number of errors only', () => {
    let programs = 0;
    let longest = 0;
    const base = defaultRecheck();
    const ds = explainClashes(inputOf(long), {
      // This checks bounded work and complete verification, independent of CPU load.
      // Keep the production recheck limit and the explicit work bounds below.
      budget: { ms: Infinity },
      recheck: {
        checkAll(sources) {
          programs += sources.length;
          longest = Math.max(longest, ...sources.map((s) => s.length));
          return base.checkAll(sources);
        },
      },
    });
    expect(ds).toHaveLength(200);
    expect(ds.every((d) => d.fixes.length > 0 && d.fixes.every((f) => f.verified))).toBe(true);
    expect(longest).toBeLessThan(100);
    expect(programs).toBeLessThan(200 * 20);
  });

  it('keep the explanation of errors past the budget, without suspects and fixes', () => {
    const ds = explainClashes(inputOf(long), { budget: { rechecks: 30 } });
    expect(ds).toHaveLength(200);
    expect(ds[0]!.fixes.length).toBeGreaterThan(0);
    const last = ds[ds.length - 1]!;
    expect(last.message).toBe(ds[0]!.message.replace('f0', 'f199'));
    expect(last.suspects).toEqual([]);
    expect(last.fixes).toEqual([]);
  });

  it('still see that changing a function breaks its other uses', () => {
    const src = 'fun shout x = x ^ "!";\nval a = shout 5;\nval b = shout "hi";';
    const d = check(src).diagnostics[0]!;
    // A shout that takes ints breaks shout "hi", so no fix changes it.
    expect(src.slice(d.suspects[0]!.span.start, d.suspects[0]!.span.end)).toBe('5');
    expect(d.fixes.length).toBeGreaterThan(0);
    expect(d.fixes.every((f) => f.edits.every((e) => e.span.start > src.indexOf('val a')))).toBe(
      true,
    );
  });
});
