import { expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';

// Recorded live from SML/NJ 110.99.3. Its trailing overloaded-operator
// cascades are intentionally suppressed by this project's established policy.
const cases: readonly [string, readonly string[], string][] = [
  [
    'fun h 0 = true + 1 | h true = 2',
    ['CLAUSE_PARAM_MISMATCH', 'ARG_MISMATCH'],
    'CLASH int ~ bool',
  ],
  [
    'fun h4 (x :: xs) = true + 1 | h4 (0 : bool) = 2',
    ['ANNOTATION_MISMATCH', 'ARG_MISMATCH'],
    'CLASH bool ~ int',
  ],
  [
    'fun h x : int = true | h y : bool = 3',
    ['CLAUSE_PARAM_MISMATCH', 'ANNOTATION_MISMATCH'],
    'CLASH int ~ bool',
  ],
  ['fun h 0 = true + 1 | h 1 = false + 2', ['ARG_MISMATCH', 'ARG_MISMATCH'], 'CLASH int ~ bool'],
  ['fun h3 x : bool = 0 + (true + 1)', ['ARG_MISMATCH', 'ANNOTATION_MISMATCH'], 'CLASH int ~ bool'],
  ['val (0 : bool) = true + 1', ['ANNOTATION_MISMATCH', 'ARG_MISMATCH'], 'CLASH bool ~ int'],
];
it.each(cases)('matches compiler diagnostic and stopping order: %s', (src, codes, clash) => {
  const r = check(src + ';');
  expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual(codes);
  const t = r.traces.at(-1)!;
  expect(factText(t, t.lines.at(-1)!)).toBe(clash);
  expect(t.lines.at(-1)?.fact.kind).toBe('clash');
});
it('types all unary inputs before any bodies, including an and group', () => {
  const r = check('fun f 0 = true + 1 and g true = false + 2 | g 0 = 3;');
  expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
    'CLAUSE_PARAM_MISMATCH',
    'ARG_MISMATCH',
    'ARG_MISMATCH',
  ]);
});

it('retains the distinct curried rule order observed in SML/NJ', () => {
  const r = check('fun h 0 x = true + 1 | h true x = 2;');
  expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
    'ARG_MISMATCH',
    'CLAUSE_PARAM_MISMATCH',
  ]);
});
it('introduces independent curried match parameters before using them', async () => {
  const { derivationProblems } = await import('./trace-check.js');
  const r = check('fun f x y = f 1 "a" + true;');
  const t = r.traces.at(-1)!;
  expect(derivationProblems(t)).toEqual([]);
  const y = t.lines.find((l) => l.fact.kind === 'has-type' && l.fact.subject.text === 'y')!;
  const link = t.lines.find((l) => l.note.includes('returns a function of the others'))!;
  expect(link.from).toContain(y.index);
});
