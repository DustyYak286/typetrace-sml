/**
 * check() runs the explainer's per-declaration checks: a redundant match is an error
 * in SML/NJ, so the declaration binds nothing; other findings are warnings.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { pipelineAvailable, typesOf } from './helpers.js';

const codes = (src: string) => check(src).diagnostics.map((d) => `${d.severity} ${d.code}`);

describe.runIf(pipelineAvailable())('declaration checks', () => {
  it('a redundant match fails the declaration', () => {
    // After a `;`, f is unbound (SML/NJ bound nothing of its phrase) ...
    const src = 'fun f 0 = 1\n  | f 0 = 2\n  | f _ = 3;\nval y = f 1\n';
    expect(codes(src)).toEqual(['error REDUNDANT_MATCH', 'error UNBOUND_VALUE']);
    expect(typesOf(check(src))).toEqual({});
    // ... but in the rest of its own phrase f keeps its type (SML/NJ's `use`
    // reports the redundant match only).
    const phrase = 'fun f 0 = 1\n  | f 0 = 2\n  | f _ = 3\nval y = f 1\n';
    expect(codes(phrase)).toEqual(['error REDUNDANT_MATCH']);
  });

  it('a nonexhaustive match is a warning and still binds', () => {
    const src = 'fun g [] = 0\n';
    expect(codes(src)).toEqual(['warning NONEXHAUSTIVE_MATCH']);
    expect(typesOf(check(src))).toEqual({ g: "'a list -> int" });
  });

  it('are skipped for a declaration with a type error', () => {
    expect(codes('fun h (x : int) = x ^ "a"\n  | h 0 = "b"\n')).toEqual(['error ARG_MISMATCH']);
  });

  // SML/NJ still warns about the value restriction in a declaration with an
  // error. Code that failed has its error type, which matches anything and is
  // not a type variable. Recorded from SML/NJ.
  const VALUE_RESTRICTION: readonly [string, boolean][] = [
    ['val x = if true then [] else (y; [])', true],
    ['val x = (1 + "a"; [])', true],
    ['val x = (1 + "a", ref [])', true],
    ['val v = (fn x => fn y => y) y []', true],
    ['val v = (fn (a, b) => b) (y, [])', true],
    ['val x = if 1 then [] else []', false],
    ['val x = 1 + "a"', false],
    ['val x = (fn z => z) (1 + "a")', false],
    ['val v = foldr (fn (a, b) => []) y []', false],
    ['val v = if true then y else []', false],
    ['val n = Integer.toString 3', false],
    // The error type is not generalized, so it is still not a type variable.
    ['val v5 = let val y26 = v4 in y26 end', false],
    ['val v = if true then [] else y', false],
    ['val v = (fn (a, b) => if true then b else a) ([], y)', false],
  ];
  for (const [src, warns] of VALUE_RESTRICTION)
    it(`value restriction after an error: ${src}`, () => {
      const found = codes(`${src}\n`);
      expect(found.some((c) => c.startsWith('error'))).toBe(true);
      expect(found.includes('warning VALUE_RESTRICTION')).toBe(warns);
    });
});

describe.runIf(pipelineAvailable())('CM.make', () => {
  it('binds what a given library exports, for the declarations after it', () => {
    const src = 'val _ = CM.make "lib/bag.cm"\nval s = Bag.single 1\nval n = Bag.size s\n';
    const signatures =
      "signature BAG = sig type 'a bag val single : 'a -> 'a bag val size : 'a bag -> int end";
    const libraries = new Map([
      ['bag.cm', { signatures, structures: [{ name: 'Bag', sig: 'BAG' }] }],
    ]);
    const r = check(src, { libraries });
    expect(r.diagnostics).toEqual([]);
    expect(typesOf(r)).toMatchObject({ s: 'int Bag.bag', n: 'int' });
  });

  it('binds nothing else for a library it does not know', () => {
    expect(codes('val _ = CM.make "other.cm"\nval s = Seq.empty ()\n')).toEqual([
      'error UNBOUND_STRUCTURE',
    ]);
  });
});
