/**
 * Overloaded operators (+, div, <, ...) used at a type constant they are not
 * defined at: SML/NJ 110.99 accepts the type while checking the declaration
 * and reports "overloaded variable not defined at type" at the operator when
 * the declaration ends. Locations are the ones SML/NJ 110.99.3 reports (see
 * the corpus files handle-type-mismatch, sequence-result and div-on-reals).
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { pipelineAvailable, typesOf } from './helpers.js';

/** Source, then the text each error starts at (in order). */
const CASES: readonly [string, string[]][] = [
  ['fun safeDiv (a, b) = a div b handle Div => "division by zero"', ['div b']],
  ['fun logAndAdd (x, y) = (print "adding\\n"; x + y) ^ "!"', ['+ y']],
  ['fun halve (x : real) = x div 2.0', ['div 2.0']],
  ['val r = 7.5 mod 2.0', ['mod 2.0']],
  ['val u = () + ()', ['+ ()']],
  ['val s = let fun add (a, b) = a + b in add ("x", "y") end', ['+ b']],
  // Not a type constant: the error is where the types meet, not at the end.
  ['fun f (p : int * int) = p + p', ['p + p']],
  // A literal fixes + to int first, so the string operand is the error.
  ['fun g (s : string) = s + 1', ['s + 1']],
  // An overloaded variable that must also admit equality (''Z[OL(+)]) fails
  // where it meets real, as SML/NJ's "equality type required".
  ['fun f x = (x + x, x = x, x : real)', ['x : real']],
  ['fun f x = (x = x, x + x, x : real)', ['x : real']],
  ['fun f x = (x < x, x = x, x : real)', ['x : real']],
  ['fun f x = (x div x, x = x, x : real)', ['x : real']],
  ['fun f x = (x = x, ~ x, x : real)', ['x : real']],
  ['fun f x = (x + x, x : real, x = x)', ['x = x']],
  // A type that admits equality but not +: checked at the end, at +.
  ['fun f x = (x = x, x + x, x : string)', ['+ x']],
  // + is defined at real; div is not.
  ['fun f x = (x + x, x div x, x : real)', ['div x']],
];

describe.runIf(pipelineAvailable())('overloading checked at the end of the declaration', () => {
  for (const [src, at] of CASES)
    it(src, () => {
      const r = check(`${src}\n`, { explain: false });
      const errors = r.diagnostics.filter((d) => d.severity === 'error');
      const starts = errors.map((d, i) =>
        src.slice(d.span.start, d.span.start + (at[i] ?? '').length),
      );
      expect(starts).toEqual(at);
    });

  it('keeps equality and overloading together when nothing fixes the type', () => {
    expect(typesOf(check('fun f x = (x = x, x + x)\n'))).toEqual({ f: 'int -> bool * int' });
    expect(typesOf(check('fun f x = (x = x, x < x, x : char)\n'))).toEqual({
      f: 'char -> bool * bool * char',
    });
  });

  it('names the operator and the type in the trace', () => {
    const r = check('fun f (a, b) = a div b handle Div => "x"\n');
    const lines = r.traces[0]!.lines;
    const clash = lines[lines.length - 1]!;
    expect(clash.fact.kind).toBe('clash');
    expect(clash.note).toBe('div works on int or word, not on a string');
  });
});

describe('literals in a program that uses other sizes of int and word', () => {
  // Recorded from SML/NJ 110.99.3. Two literal types meet with no operator
  // between them: they stay literals of their kind (a word list, not a clash).
  it('a list of word literals is a word list, also as an argument', () => {
    const r = check(
      'val w : Word8.word = 0w1\nval l = [0w88, 0w110, 0w132]\n' +
        'val v = Word8Vector.fromList [0w88, 0w110]\nval n = [1, 2, IntInf.fromInt 3]\n',
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(typesOf(r)).toMatchObject({
      l: 'word list',
      v: 'Word8Vector.vector',
      n: '?.intinf list',
    });
  });

  it('a word literal pattern takes its written word type in one line', () => {
    const r = check('val w : Word8.word = 0w1\nfun f (0w0 : Word8.word) = 13\n');
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(typesOf(r)).toMatchObject({ f: 'Word8.word -> int' });
    const t = r.traces.find((x) => x.title === 'fun f')!;
    expect(t.lines[1]?.note).toBe('0w0 is a value of type Word8.word, matching the written type');
  });
});
