import { check } from '@typetrace/engine';
import { describe, expect, it } from 'vitest';
import { indexProgram } from '../src/model/nodes';
import { clauseSections } from '../src/model/sections';

/** The headers a student sees, in order, with the code each one shows. */
function headers(source: string, title: string): string[] {
  const r = check(source);
  const t = r.traces.find((x) => x.title === title)!;
  const sections = clauseSections(t, r.parse.program, indexProgram(r.parse.program).spans, source)!;
  return sections
    .filter((s, i) => i === 0 || sections[i - 1]!.key !== s.key)
    .map((s) => (s.code ? `${s.label}: ${s.code}` : s.label));
}

describe('clause headers follow the order SML/NJ checks clauses in', () => {
  it('a one-argument fun: every clause input first, then every result', () => {
    const src =
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree\n" +
      "fun count (Empty: 'a tree): int = 0\n  | count (Node (left, _, right)) = count left + count right + 1\n";
    expect(headers(src, 'fun count')).toEqual([
      'Start',
      "Clause 1 · input: count (Empty: 'a tree)",
      'Clause 2 · input: count (Node (left, _, right))',
      'Clause 1 · result: : int = 0',
      'Clause 2 · result: = count left + count right + 1',
      'Result',
    ]);
  });

  it('fun ... and ...: all inputs of the group, then all results', () => {
    const src = 'fun ev 0 = true | ev n = od (n - 1) and od 0 = false | od n = ev (n - 1)\n';
    expect(headers(src, 'fun ev and od')).toEqual([
      'Start',
      'ev, clause 1 · input: ev 0',
      'ev, clause 2 · input: ev n',
      'od, clause 1 · input: od 0',
      'od, clause 2 · input: od n',
      'ev, clause 1 · result: = true',
      'ev, clause 2 · result: = od (n - 1)',
      'od, clause 1 · result: = false',
      'od, clause 2 · result: = ev (n - 1)',
      'Result',
    ]);
  });

  it('a curried fun is checked clause by clause, so each clause keeps one header', () => {
    const src = 'fun map f [] = [] | map f (x :: xs) = f x :: map f xs\n';
    expect(headers(src, 'fun map')).toEqual([
      'Start',
      'Clause 1: map f [] = []',
      'Clause 2: map f (x :: xs) = f x :: map f xs',
      'Result',
    ]);
  });
});
