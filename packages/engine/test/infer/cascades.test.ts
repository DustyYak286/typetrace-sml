/**
 * One error where SML/NJ reports one: a disagreement is not reported again
 * by the code around it, nor by the rest of the same construct. Counts
 * recorded from SML/NJ.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { printType } from '../../src/types/print.js';
import { errorCount, pipelineAvailable } from './helpers.js';

const CASES: readonly [string, number][] = [
  ['fun add (x, y) = x + y\nval three = add 1 2', 1],
  ['val avg = (3 + 4) / 2', 1],
  ['val b = (fn x => x) = (fn y => y)', 1],
  ['val l = map size [1, 2, 3]', 1],
  ['val p = (1 + "a", 2 ^ 3)', 2],
  ['fun f x = if x then 1 else "a"', 1],
  ['val q = [1, "a", 2.0]', 1],
  ['fun half (n : int) = n / 2', 1],
  // Int.toString 2.5 fails, and so does ^ on its int right operand.
  ['val s = Int.toString 2.5 ^ 3', 2],
  // A match is typed on its own: its rules disagree (one error), and then
  // its type, the first rule's, meets the context (another). From the generator's
  // random programs.
  ['val v = (case false of true => true | _ => "sml") : string', 2],
  ['fun f (x : int) = (case [] of [] => "" | (z :: zs) => 0) + 0', 2],
  ["fun f (x : 'a) : string -> int = case 0 of 2 => 1 | z => true", 2],
  ['val v = getOpt (case [] of [] => 0 | (z :: zs) => true)', 2],
  ['fun f x = case 0 of NONE => 0 | (SOME z) => "b"', 2],
  // The rules agree with each other; only the case object does not.
  ['fun f x = 0 * (case 1.0 of 2 => (~3) | z => z)', 1],
  // fn is typed before it meets foldr's parameter type: one error.
  ['val total = foldr (fn x => fn acc => x + acc) 0 [1, 2, 3]', 1],
  // A curried function's written result type constrains its body only; a
  // recursive call does not see it (one error, at the constraint).
  [
    'fun g (x : string) (y : bool) : real -> int = case SOME 1 of NONE => [] | SOME z => g "a" y',
    1,
  ],
  ['fun f (x : int) : string = if x = 0 then [] else f (x - 1)', 1],
  // A handle has the type of the expression it handles.
  ['fun f (x : int) = x\nval h = (f 1 handle Div => 1 | Overflow => "x") : bool', 2],
  ['fun f (x : int) = x\nval h = (f 1 handle Div => "y" | Overflow => "x") : int', 1],
  // An if whose test is not a bool has the error type; its branches are not
  // compared. The test is checked after both branches are typed.
  ['val x = if 0 then 1 else "a"', 1],
  ['fun f z = if z then (if false then 0 else z) else 1', 1],
  ['fun f0 (x0 : int) (x1 : int) : int -> int = if 0 then f0 0 0 else true', 1],
  // [a, b, c] is a :: b :: c :: nil: one error per :: that fails, innermost first.
  ['val x = [true, 1, "a", true]', 2],
  ['val x = [1, 2, "a", true]', 1],
  ['val y = fn z => [z, (1, ""), z + 8]', 1],
  // Both operands are typed before either meets the operator: x11 is a pair.
  [
    'fun f0 ((x0, x1) : string * int) = 0\nfun f1 (x10 : real) : string -> string = fn x11 => x11 ^ (f0 x11)',
    2,
  ],
  // A curried function is 'a -> 'b inside its own body; its patterns and the
  // rest of its type are checked after the body.
  ["fun f0 (x0 : 'a list) (x1 : int list) = if f0 0 then 0 else 0", 2],
  ['fun f2 (x14 : real -> bool) (x15 : bool) = [0, f2 0]', 2],
  ['fun f (x : int) (y : int) : int -> int = if true then f x x x else (fn z => 0)', 1],
  ['fun f (x : int) (y : int) = if x = 0 then [] else f (x - 1)', 1],
  ['fun f x y = (f x) + 1', 1],
  ['fun f x y = f (x, y)', 1],
  ['fun f 0 y = y | f x y = f (x - 1)', 1],
  // A case object that disagrees is an error for the whole case: the
  // overloaded * inside it is not reported again (SML/NJ 110.99.3).
  ['fun f2 (x17 : int) ((x18, x19) : bool * int list) = case 0 of (z22, z23) => ("b" * "")', 1],
  // The error type of the failed inner if matches the else branch without
  // becoming an int, so @ does not fail too (SML/NJ 110.99.3).
  ['val v2 = [] @ (if true then (if true then 0 else false) else 0)', 1],
  // A failed unification keeps what it bound before the clash: the rules
  // make z4 a real, so the case object (string * int) then fails too.
  [
    'fun f1 (x2 : \'b) = case ("hi", 0) of (z3, z4) => (case false of true => (z4, z4) | _ => (2.5, 7))',
    2,
  ],
  ['fun g (f : int * int -> int) = fn a => (f (a, "s"); a ^ "t")', 2],
  // ...and nothing after it: a stays free, so a ^ "t" is fine.
  ['fun g (f : int * int -> int) = fn a => (f ("s", a); a ^ "t")', 1],
  ['val h = fn a => (1 ^ a; a + 1)', 1],
  ['fun h a = (("s", a) : int * int; a ^ "t")', 1],
  ['fun g (f : int * int * int -> int) = fn a => (f (a, "s", a); a ^ "t")', 2],
  // Left to right, whatever order the parts were typed in.
  ['fun g (f : int -> int) = fn a => (a ^ f 1; a + 1)', 2],
  ['fun g (f : int -> int) = fn a => (((f 1, a), a) : (string * int) * string; a + 1)', 1],
  // Every part of a tuple is typed before any is compared: x ^ "s" makes x a
  // string, so the error is at h, not at ^ (same count, different place).
  ['fun t (h : int * string -> int) = let fun id y = y in fn x => h (id x, x ^ "s") end', 1],
  // getOpt's operand clashes after z2 became 'a option, so the rules then
  // disagree too (generator seed 706072).
  [
    'fun f0 ((x0, x1) : (real * int) * real) = case 0 of 2 => 4 | z2 => (getOpt (z2, (z2, true)))',
    2,
  ],
  // An overloaded operator's type is not made the error type: + is still
  // checked at bool (generator seed 708063). A plain variable's is.
  ['val v1 = (0 0) + true', 2],
  ['val h = fn x => ((0 0) < x; x ^ "s"; x andalso true)', 2],
  ['val h = fn x => (if true then x else (0 0); x ^ "s"; x andalso true)', 1],
  // A name applied in a pattern that is not a constructor (or a constant
  // constructor given an argument) binds nothing in its argument: each use
  // of those variables is an unbound name too.
  ['fun f (Var x) = Var x', 3],
  ['fun f (Var x) = x + x', 3],
  ['fun f (Var (x, y)) = (x, y)', 3],
  ['val g = fn (Var x) => 1', 1],
  ['val h = case 1 of Var x => x | _ => 0', 2],
  ['fun f (hd x) = x', 2],
  ['fun f (NONE x) = x', 2],
  ['fun f (Var x :: xs) = (x, xs)', 2],
  ['fun f (Var x) (Var y) = x + y', 4],
  ['fun f (Var (x as y)) = (x, y)', 3],
];

describe.runIf(pipelineAvailable())('error cascades', () => {
  for (const [src, n] of CASES)
    it(src.replace(/\n/g, ' / '), () => {
      expect(errorCount(check(`${src}\n`, { explain: false }))).toBe(n);
    });
});

describe.runIf(pipelineAvailable())(
  'the parts of a tuple are typed before they are compared',
  () => {
    it('reports the clash at the application, as SML/NJ does', () => {
      const src =
        'fun t (h : int * string -> int) = let fun id y = y in fn x => h (id x, x ^ "s") end\n';
      const errors = check(src, { explain: false }).diagnostics.filter(
        (d) => d.severity === 'error',
      );
      expect(errors.map((d) => src.slice(d.span.start, d.span.end))).toEqual(['h (id x, x ^ "s")']);
    });
  },
);

describe.runIf(pipelineAvailable())('curried functions used in their own body', () => {
  const start = (src: string) => {
    const line = check(`${src}\n`).traces[0]?.lines[0];
    return line?.fact.kind === 'has-type' ? printType(line.fact.type) : null;
  };
  it('start from the most general type when they type check', () => {
    expect(start('fun add x y = if x = 0 then y else 1 + add (x - 1) y')).toBe("'a -> 'b -> 'c");
  });
  it("start as SML/NJ sees them, 'a -> 'b, when their declaration fails", () => {
    expect(start('fun f x y = (f x) + 1')).toBe("'a -> 'b");
  });
});
