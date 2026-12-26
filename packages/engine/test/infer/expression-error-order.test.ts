/** Ordered observations from SML/NJ 110.99.3, run with SMLNJ_HOME set.
 * Secondary "overloaded variable not defined" reports inside an already
 * diagnosed expression are deliberately omitted by this engine (ORACLE-QUIRKS).
 * These assertions never sort diagnostics or compare only source positions.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { factText } from './helpers.js';

const app = 'operator and operand do not agree';
const test = 'test expression in if is not of type bool';
const arms = 'types of if branches do not agree';
const obj = 'case object and rules do not agree';
const rules = 'types of rules do not agree';
const cases: [string, string[], string[]][] = [
  ['val f = fn (1 : bool) => 1 | 0 => 2', ['pattern and constraint do not agree'], ['1 : bool']],
  ['fun f x = if (1 + true) then (2 + false) else 0', [app, app], ['1 + true', '2 + false']],
  ['fun f x = if 0 then true + 1 else 0', [app, test], ['true + 1', 'if 0']],
  ['fun f x = if x then x else 0', [arms], ['then branch: bool']],
  ['fun f x = if x then 0 else x', [arms], ['else branch: bool']],
  ['val x = if 0 then true else 1', [test], ['if 0']],
  [
    'val x = if 0 then true + 1 else false + 2',
    [app, app, test],
    ['true + 1', 'false + 2', 'if 0'],
  ],
  ['val x = case 0 of true => 1 | false => true + 1', [app, obj], ['true + 1', 'case 0']],
  ['fun f x = case x of true => x | false => 0', [obj], ['object:']],
  ['val x = case 0 of true => true | false => 1', [rules, obj], ['false => 1', 'case 0']],
  ['fun f x = case x of 0 => x | 1 => true', [obj], ['object: bool']],
  [
    'fun f x = case x of 0 => true + 1 | (1 : bool) => 2',
    [app, 'pattern and constraint do not agree'],
    ['true + 1', '1 : bool'],
  ],
  [
    'val f = fn 0 => true + 1 | (1 : bool) => 2',
    [app, 'pattern and constraint do not agree'],
    ['true + 1', '1 : bool'],
  ],
  ['val x = 1 (true + 1)', [app, 'operator is not a function'], ['true + 1', '1 (true + 1)']],
  ['val x = (1 + true) (2 + false)', [app, app], ['1 + true', '2 + false']],
  ['val x = (1 + true, "s" ^ 2)', [app, app], ['1 + true', '"s" ^ 2']],
  ['val x = let val a = 1 + true in "s" ^ 2 end', [app, app], ['1 + true', '"s" ^ 2']],
  ['val x = (1 + true) andalso ("s" ^ 2)', [app, app], ['1 + true', '"s" ^ 2']],
  [
    'val x = 0 andalso (1 + true)',
    [app, 'operand of andalso is not of type bool'],
    ['1 + true', '0 andalso'],
  ],
  [
    'val x = 0 orelse (1 + true)',
    [app, 'operand of orelse is not of type bool'],
    ['1 + true', '0 orelse'],
  ],
  [
    'val x = while 0 do (1 + true)',
    [app, 'test expression in while is not of type bool'],
    ['1 + true', 'while 0'],
  ],
];

describe('SML/NJ expression error order', () => {
  for (const [source, headlines, excerpts] of cases)
    it(source, () => {
      const r = check(source + ';\n');
      const errors = r.diagnostics.filter((d) => d.severity === 'error');
      expect(
        errors.map((d) => (d.smlnjMessage ?? '').split('\n')[0]!.replace(/ \[.*$/, '')),
      ).toEqual(headlines);
      for (const [i, excerpt] of excerpts.entries())
        expect(errors[i]!.smlnjMessage).toContain(excerpt);
      const trace = r.traces.at(-1)!;
      const last = trace.lines.at(-1)!;
      expect(last.fact.kind).toBe('clash');
      if (last.fact.kind === 'clash') expect(r.diagnostics[last.fact.diagnostic]).toBe(errors[0]);
      // It must be an actual conflict, not a remaining result or substitution.
      // SML/NJ shows bool versus its integer-literal type in these first conflicts.
      expect(factText(trace, last)).toMatch(/^CLASH (bool ~ int|int ~ bool)$/);
    });
  it('lists name errors before type errors within their declaration', () => {
    for (const [source, expected] of [
      ['val x = missing (1 + true)', ['UNBOUND_VALUE', 'ARG_MISMATCH']],
      ['val x = (1 + true, missing)', ['UNBOUND_VALUE', 'ARG_MISMATCH']],
    ] as const)
      expect(
        check(source)
          .diagnostics.filter((d) => d.severity === 'error')
          .map((d) => d.code),
      ).toEqual(expected);
  });
});
