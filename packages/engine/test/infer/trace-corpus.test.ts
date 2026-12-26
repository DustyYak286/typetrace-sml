/**
 * Every core derivation of the corpus (and of the private corpus, when it is
 * there) reads as a teacher would want: no type variable
 * from nowhere, no fact stated twice (see trace-check.ts). Structures,
 * signatures and functors are left to the modules' own tests.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { corpusFiles, rel } from '../../../../tools/oracle/corpus.js';
import { check } from '../../src/index.js';
import { arrow, con, tuple, tvar } from '../../src/contracts/types.js';
import type { Type } from '../../src/contracts/types.js';
import type { TraceLine } from '../../src/contracts/trace.js';
import { intType, boolType } from '../../src/types/builtins.js';
import { pipelineAvailable } from './helpers.js';
import {
  citationProblems,
  noteProblems,
  ruleShapeProblems,
  equationEvidenceProblems,
  finalBindingProblems,
  redundancyProblems,
  derivationProblems,
} from './trace-check.js';

// A top-level local around a structure, signature or functor is a module declaration too.
const MODULE_TITLE = /^(local )?(structure|signature|functor) /;

describe.runIf(pipelineAvailable())('corpus derivations read well', () => {
  for (const file of corpusFiles('all')) {
    it(rel(file), () => {
      const r = check(readFileSync(file, 'utf8'));
      const problems = r.traces
        .filter((t) => !MODULE_TITLE.test(t.title))
        .flatMap((t) => [
          ...derivationProblems(t),
          ...citationProblems(t),
          ...equationEvidenceProblems(t),
          ...ruleShapeProblems(t),
          ...finalBindingProblems(t, r.bindings),
          ...noteProblems(t),
          ...redundancyProblems(t),
        ]);
      expect(problems).toEqual([]);
    });
  }
});

// Small malformed derivations exercise the checker independently of inference.
describe('derivation quality checks', () => {
  const t = check('fun halved x = x div 2').traces[0]!;
  it('rejects missing, self and forward citations', () => {
    const changed = {
      ...t,
      lines: t.lines.map((l, i) => (i === 1 ? { ...l, from: [2, 3, 99] } : l)),
    };
    expect(citationProblems(changed)).toHaveLength(3);
    expect(citationProblems(t)).toEqual([]);
  });
  it('rejects machinery words and repeated citation prose', () => {
    const changed = { ...t, lines: [{ ...t.lines[0]!, note: 'fresh constraint from (1)' }] };
    expect(noteProblems(changed)).toHaveLength(2);
    expect(noteProblems(t)).toEqual([]);
  });
  it('rejects a type assertion labelled as an equation', () => {
    expect(ruleShapeProblems({ ...t, lines: [{ ...t.lines[0]!, rule: 'unify' }] })).toHaveLength(1);
  });
  it('requires evidence for both sides of an equation', () => {
    const equation = t.lines.find((l) => l.fact.kind === 'equal')!;
    expect(
      equationEvidenceProblems({
        ...t,
        lines: t.lines.map((l) => (l === equation ? { ...l, from: [] } : l)),
      }).length,
    ).toBeGreaterThan(0);
    expect(equationEvidenceProblems(t)).toEqual([]);
  });
  it('builds tuple and arrow evidence from cited parts and substitutions', () => {
    for (const source of [
      'fun diagonal (w, h) = Math.sqrt (w*w + h*h)',
      'fun sum xs = foldl (fn (x, acc) => x + acc) 0 xs',
    ])
      expect(equationEvidenceProblems(check(source).traces[0]!)).toEqual([]);
  });
  it('rejects unrelated extra equation citations', () => {
    const changed = {
      ...t,
      lines: t.lines.map((l) => (l.index === 6 ? { ...l, from: [...l.from, 3] } : l)),
    };
    expect(equationEvidenceProblems(changed)).toHaveLength(1);
  });
  const has = (index: number, type: Type): TraceLine => ({
    ...t.lines[0]!,
    index,
    from: [],
    focus: [index],
    fact: { kind: 'has-type', subject: { node: index, text: `v${index}` }, type },
  });
  const equal = (index: number, left: Type, right: Type, from: number[]): TraceLine => ({
    ...t.lines[5]!,
    index,
    from,
    focus: [],
    fact: { kind: 'equal', left, right },
  });
  const problems = (...lines: TraceLine[]) => equationEvidenceProblems({ ...t, lines });
  it('builds compounds but does not import uncited variables or constructors', () => {
    const a = tvar(900),
      b = tvar(901),
      c = tvar(902);
    const witness = has(1, arrow(a, b));
    expect(problems(witness, equal(2, a, tuple([a, b]), [1]))).toEqual([]);
    expect(problems(witness, has(2, c), equal(3, a, tuple([b, c]), [1]))).toHaveLength(1);
    if (intType.tag !== 'con') throw new Error('int must be a constructor');
    const foreignInt = con({ ...intType.con, stamp: 99999 });
    expect(problems(has(1, intType), equal(2, intType, foreignInt, [1]))).toHaveLength(1);
  });
  it('uses only cited substitutions, in either direction and inside compound types', () => {
    const a = tvar(900),
      b = tvar(901),
      c = tvar(902);
    const lines = [has(1, arrow(a, b)), has(2, c), equal(3, b, c, [1, 2])];
    expect(problems(...lines, equal(4, a, arrow(a, c), [1, 3]))).toEqual([]);
    expect(problems(...lines, equal(4, a, arrow(a, c), [1]))).toHaveLength(1);
  });
  it('allows focused subject context but rejects an unrelated equation', () => {
    const a = tvar(900),
      b = tvar(901),
      c = tvar(902);
    const context = has(1, c);
    const eq = equal(3, a, b, [1, 2]);
    expect(problems(context, has(2, arrow(a, b)), { ...eq, focus: [1] })).toEqual([]);
    expect(problems(context, has(2, arrow(a, b)), eq)).toHaveLength(1);
    expect(
      problems(
        has(1, arrow(a, b)),
        has(2, c),
        has(3, boolType),
        equal(4, c, boolType, [2, 3]),
        equal(5, a, b, [1, 4]),
      ),
    ).toHaveLength(1);
  });
  it('limits implicit introductions to new variables and boolean syntax', () => {
    const a = tvar(900),
      b = tvar(901),
      c = tvar(902);
    const start = { ...equal(2, a, arrow(b, c), [1]), rule: 'start-general' as const };
    expect(problems(has(1, a), start)).toEqual([]);
    expect(problems(has(1, a), has(2, b), { ...start, index: 3 })).toHaveLength(1);
    const operand = equal(2, a, boolType, [1]);
    expect(problems(has(1, a), operand)).toHaveLength(1);
    expect(problems(has(1, a), { ...operand, note: 'the operands of andalso are bools' })).toEqual(
      [],
    );
  });
  it('requires the left side even when the rule introduces the right side', () => {
    const a = tvar(900),
      b = tvar(901);
    const restriction = { ...equal(2, a, intType, [1]), rule: 'value-restriction' as const };
    expect(problems(has(1, a), restriction)).toEqual([]);
    expect(problems(has(1, b), restriction).some((p) => p.includes('left side'))).toBe(true);
  });
  it.each([
    [
      'fun diagonal (w, h) = Math.sqrt (w*w + h*h)',
      [
        [],
        [1],
        [1],
        [1, 2, 3],
        [1],
        [],
        [],
        [],
        [8],
        [2, 9],
        [8],
        [],
        [12],
        [3, 13],
        [12],
        [7, 11],
        [7, 15],
        [7],
        [6, 18],
        [6],
        [5, 20],
        [1, 4, 10, 14, 16, 17, 19, 21],
      ],
    ],
    [
      'fun sum xs = foldl (fn (x, acc) => x + acc) 0 xs',
      [
        [],
        [1],
        [1],
        [],
        [],
        [5],
        [5],
        [5, 6, 7],
        [5],
        [],
        [10, 9],
        [6, 11],
        [10, 9],
        [7, 13],
        [10],
        [9, 15],
        [4, 5, 8, 12, 14, 16],
        [17],
        [17],
        [4, 18, 19],
        [],
        [20, 21],
        [20, 22],
        [23, 3],
        [2, 24],
        [23],
        [3, 26],
        [1, 25, 27],
      ],
    ],
    ['val r = ref []', [[], [1], [], [], [3, 4], [3, 5], [2, 6], [1, 7], [1, 7, 8]]],
    [
      'fun f (x,y) = (x + y, x = y)',
      [
        [],
        [1],
        [1],
        [1, 2, 3],
        [1],
        [],
        [6],
        [2, 7],
        [6],
        [3, 9],
        [6],
        [],
        [12],
        [2, 8, 13],
        [2, 8, 13, 14],
        [12],
        [11, 14, 16],
        [5, 17],
        [6, 14],
        [1, 4, 8, 10, 14, 18, 19],
      ],
    ],
    [
      'fun f s = case s of ([], [], x) => true | _ => false',
      [[], [1], [1], [2], [], [], [], [], [], [4, 5, 6, 7], [8, 9, 10], [3, 11], [1, 10, 12]],
    ],
  ] as const)('pins every citation in %s', (source, from) => {
    const trace = check(source).traces[0]!;
    expect(trace.lines.map((l) => l.from)).toEqual(from);
    expect(equationEvidenceProblems(trace)).toEqual([]);
  });
  it('cites pattern constructors and omits substitutions of unrelated tuple components', () => {
    const source = 'fun f x = case x of (0, []) => true | (_, c::cs) => Char.isDigit c';
    const trace = check(source).traces[0]!;
    expect(trace.lines[15]!.from).toEqual([5, 8]);
    expect(equationEvidenceProblems(trace)).toEqual([]);
    const layered = check('fun f x = case x of y as SOME _ => y | NONE => f x').traces[0]!;
    expect(layered.lines[10]!.from).toEqual([5, 9, 7, 10]);
    expect(equationEvidenceProblems(layered)).toEqual([]);
  });
  it('accepts an empty flexible record and the implicit exception type', () => {
    expect(equationEvidenceProblems(check('fun f {...} = 1').traces[0]!)).toEqual([]);
    expect(equationEvidenceProblems(check('fun f e = raise e').traces[0]!)).toEqual([]);
    expect(equationEvidenceProblems(check('val x = 1 handle e => 2').traces[0]!)).toEqual([]);
  });
  it('retains unit evidence through equations and type abbreviations', () => {
    const trace = check('type pos = unit; fun f x = case x of (a,b) => (a : pos) | (c,d) => c')
      .traces[1]!;
    expect(equationEvidenceProblems(trace)).toEqual([]);
  });
  it('detects an unintroduced variable, as a lone wildcard handler once had', () => {
    // The engine now states `_ : 'b` before `'b = exn`; without that line the
    // equation's left side has no evidence.
    const trace = check('val x = 1 handle _ => 2').traces[0]!;
    expect(equationEvidenceProblems(trace)).toEqual([]);
    const wildcard = trace.lines.findIndex((l) => l.note === '_ matches any value');
    expect(wildcard).toBeGreaterThan(0);
    const without = trace.lines
      .filter((_, i) => i !== wildcard)
      .map((l) => ({ ...l, from: l.from.filter((n) => n !== wildcard + 1) }));
    const problems = equationEvidenceProblems({ ...trace, lines: without });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('left side');
  });
  it('requires the final binding type and accepts a change of variable letters', () => {
    const r = check('fun len [] = 0 | len (_ :: xs) = 1 + len xs');
    const trace = r.traces[0]!;
    expect(finalBindingProblems(trace, r.bindings)).toEqual([]);
    expect(
      finalBindingProblems({ ...trace, lines: trace.lines.slice(0, -1) }, r.bindings),
    ).toHaveLength(1);
  });
  it('rejects a repeated fact without any new evidence', () => {
    const first = t.lines[0]!;
    expect(redundancyProblems({ ...t, lines: [first, { ...first, index: 2 }] })).toHaveLength(1);
  });
});
