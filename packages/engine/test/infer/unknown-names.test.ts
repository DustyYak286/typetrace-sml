import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';

describe('name checks before type checks', () => {
  it('does not call a known datatype constructor undefined when used as an exception', () => {
    const r = check('exception E = SOME');
    expect(r.diagnostics[0]?.code).toBe('UNBOUND_CONSTRUCTOR');
    expect(r.traces.flatMap((t) => t.lines).some((l) => l.fact.kind === 'name-error')).toBe(false);
  });
  it('names an undefined qualified constructor even without a pattern argument', () => {
    const r = check('fun h List.Smoe = 0');
    const first = r.traces[0]!.lines[0]!;
    expect(first.fact.kind).toBe('name-error');
    expect(first.rule).toBe('name-resolution');
    if (first.fact.kind === 'name-error') expect(first.fact.subject.text).toBe('List.Smoe');
  });
  for (const source of ['val x = (1 + true, missing)', 'val y = (missing, 1 + true)'])
    it(source, () => {
      const r = check(source);
      const t = r.traces[0]!;
      expect(t.lines[0]!.rule).toBe('name-resolution');
      expect(t.lines[0]!.note).toContain('before it checks types');
      expect(t.lines.at(-1)!.fact.kind).toBe('clash');
      expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
        'UNBOUND_VALUE',
        'ARG_MISMATCH',
      ]);
    });
  it('does not learn a type from an unknown value', () => {
    const r = check('val x = let val y = missing in (y + 1, not y) end');
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
      'UNBOUND_VALUE',
    ]);
    expect(r.traces[0]!.lines[0]!.rule).toBe('name-resolution');
  });
});

// Complete short derivations: facts, rule, citations and explanation are reviewed together.
import { factText } from './helpers.js';
import { citationProblems, derivationProblems, noteProblems } from './trace-check.js';
describe('whole derivations with unknown names', () => {
  for (const source of [
    'val x = (1 + true, missing)',
    'val y = (missing, 1 + true)',
    'fun g (x : int lsit) = x',
    'fun g (x:int lsit) = (x+1, not x)',
    'val n = List.lenght [1, 2]',
    'val n = Lst.map (fn x => x) [1,2]',
    'fun h (Smoe x) = (x, 1 + true)',
    'val x = (missing, absent, 1 + true)',
    'val x = let val y = missing in (y + 1, not y) end',
    'fun f n = if n = 0 then 1 else n * fact (n - 1)',
  ])
    it(source, () => {
      const r = check(source);
      const t = r.traces[0]!;
      expect(
        t.lines.map((l) => ({ fact: factText(t, l), rule: l.rule, from: l.from, note: l.note })),
      ).toMatchSnapshot();
      expect(citationProblems(t)).toEqual([]);
      expect(derivationProblems(t)).toEqual([]);
      expect(noteProblems(t)).toEqual([]);
      expect(
        t.lines.filter((l) => l.rule === 'name-resolution').every((l) => l.bindings.length === 0),
      ).toBe(true);
    });
  it('suggests only an unambiguous nearby name in the searched scope', () => {
    expect(check('val x = List.lenght []').diagnostics[0]?.detail).toContain(
      'possible fix is List.length',
    );
    expect(check('fun f n = fact n').diagnostics[0]?.detail).toContain('possible fix is f');
    expect(
      check('val cat = 1; val cot = 2; val x = cut').diagnostics.find(
        (d) => d.code === 'UNBOUND_VALUE',
      )?.detail,
    ).not.toContain('possible fix');
  });
});

describe('a name bound to an unknown value inside the declaration', () => {
  it('leaves no line about a variable nothing introduced', async () => {
    const { equationEvidenceProblems } = await import('./trace-check.js');
    // buf's type is the unknown name's placeholder: neither buf : 'b nor
    // missing 1 : 'b may stay (the second once claimed 'b from nowhere).
    const t = check('val z = let val buf = missing 1 in 2 end').traces[0]!;
    expect(t.lines.map((l) => factText(t, l))).toEqual([
      'missing: not defined',
      "z : 'a",
      "let val buf = missing 1 in 2 end : 'a",
      '1 : int',
      '2 : int',
      "'a = int",
    ]);
    expect(derivationProblems(t)).toEqual([]);
    expect(citationProblems(t)).toEqual([]);
    expect(equationEvidenceProblems(t)).toEqual([]);
  });
});
