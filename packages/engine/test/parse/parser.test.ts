import { describe, expect, it } from 'vitest';
import type { FunDec, InfixAppExp, TopDec, TypeDec, ValDec } from '../../src/contracts/ast.js';
import { parse } from '../../src/parse/index.js';
import { invariantViolations, sexp, sexpExp } from './helpers.js';

describe('expressions', () => {
  it.each([
    ['1 + 2 * 3', '(+ 1 (* 2 3))'],
    ['1 * 2 + 3', '(+ (* 1 2) 3)'],
    ['1 - 2 - 3', '(- (- 1 2) 3)'],
    ['x :: y :: zs', '(:: x (:: y zs))'],
    ['xs @ ys @ zs', '(@ xs (@ ys zs))'],
    ['1 :: [2] @ [3]', '(:: 1 (@ [2] [3]))'],
    ['a = b andalso c < d', '(andalso (= a b) (< c d))'],
    ['a orelse b andalso c', '(orelse a (andalso b c))'],
    ['a andalso b orelse c', '(orelse (andalso a b) c)'],
    ['a andalso b andalso c', '(andalso a (andalso b c))'],
    ['a orelse b orelse c', '(orelse a (orelse b c))'],
    ['a orelse b andalso c andalso d orelse e', '(orelse a (orelse (andalso b (andalso c d)) e))'],
    ['a andalso b andalso if c then d else e', '(andalso a (andalso b (if c d e)))'],
    ['a andalso b andalso c : bool', '(andalso a (andalso b (: c bool)))'],
    ['f x y', '((f x) y)'],
    ['f x + g y', '(+ (f x) (g y))'],
    ['f (x, y)', '(f (, x y))'],
    ['f o g', '(o f g)'],
    ['r := !r + 1', '(:= r (+ (! r) 1))'],
    ['~3', '~3'],
    ['~ x', '(~ x)'],
    ['~x', '(~ x)'],
    ['x - ~1', '(- x ~1)'],
    ['op + (1, 2)', '(op + (, 1 2))'],
    ['op+', 'op +'],
    ['op ::', 'op ::'],
    ['op =', 'op ='],
    ['foldr (op ^) ""', '((foldr op ^) "")'],
    ['List.map Int.toString xs', '((List.map Int.toString) xs)'],
    ['Int.+ (1, 2)', '(Int.+ (, 1 2))'],
    ['()', '()'],
    ['(1)', '1'],
    ['((1, 2))', '(, 1 2)'],
    ['(1, "a", #"b", 2.5)', '(, 1 "a" #"b" 2.5)'],
    ['[]', '[]'],
    ['[1, 2, 3]', '[1 2 3]'],
    ['{name = "Ada", year = 3}', '{name="Ada" year=3}'],
    ['{1 = x, 2 = y}', '{1=x 2=y}'],
    ['{+ = 1, * = 2, :: = 3}', '{+=1 *=2 ::=3}'],
    ['{}', '{}'],
    ['#name student', '(#name student)'],
    ['#1 (1, 2)', '(#1 (, 1 2))'],
    ['# + r', '(#+ r)'],
    ['(print "a"; 1)', '(seq (print "a") 1)'],
    ['(a; b; c)', '(seq a b c)'],
    ['let val x = 1 in x end', '(let ((val (x 1))) x)'],
    ['let val x = 1; val y = 2; in x; y end', '(let ((val (x 1)) (val (y 2))) x y)'],
    ['let in 3 end', '(let () 3)'],
    ['x : int', '(: x int)'],
    ['(x : int) + 1', '(+ (: x int) 1)'],
    ['a andalso b : bool', '(andalso a (: b bool))'],
    ['if a then b else c', '(if a b c)'],
    ['if a then b else if c then d else e', '(if a b (if c d e))'],
    ['if a then 1 else 2 + 3', '(if a 1 (+ 2 3))'],
    ['fn x => x + 1', '(fn (=> x (+ x 1)))'],
    ['fn 0 => 1 | n => n', '(fn (=> 0 1) (=> n n))'],
    ['(fn x => x) 3', '((fn (=> x x)) 3)'],
    ['case x of [] => 0 | _ :: xs => 1', '(case x (=> [] 0) (=> (:: _ xs) 1))'],
    [
      'case a of 0 => case b of 1 => 2 | _ => 3 | _ => 4',
      '(case a (=> 0 (case b (=> 1 2) (=> _ 3) (=> _ 4))))',
    ],
    ['raise Fail "x"', '(raise (Fail "x"))'],
    ['raise E handle E => 1', '(raise (handle E (=> E 1)))'],
    ['f x handle Div => 0', '(handle (f x) (=> Div 0))'],
    ['a orelse b handle E => c', '(handle (orelse a b) (=> E c))'],
    ['x handle A => 1 | B => 2', '(handle x (=> A 1) (=> B 2))'],
    ['while !i < 10 do i := !i + 1', '(while (< (! i) 10) (:= i (+ (! i) 1)))'],
    ['a andalso if b then c else d', '(andalso a (if b c d))'],
    ['a orelse raise Fail "no"', '(orelse a (raise (Fail "no")))'],
    ['a andalso fn x => x', '(andalso a (fn (=> x x)))'],
    ['f x before g y', '(before (f x) (g y))'],
    ['0w7 + 0wx1F', '(+ 0w7 0wx1F)'],
    ['0x1F + ~0x1', '(+ 0x1F ~0x1)'],
    ['1.5e~3 * 2E10', '(* 1.5e~3 2E10)'],
    ['x=~1', '((x =~) 1)'],
  ])('%s', (src, expected) => {
    expect(sexpExp(src + ';')).toBe(expected);
  });

  it('keeps a top-level expression as val it = e', () => {
    const r = parse('1 + 2;');
    const td = r.program?.decs[0] as TopDec;
    expect(td.topExp).toBe(true);
    const vd = td.dec as ValDec;
    expect(vd.kind).toBe('ValDec');
    const b = vd.bindings[0];
    expect(b?.pat).toMatchObject({
      kind: 'VarPat',
      name: { name: 'it' },
      span: { start: 0, end: 0 },
    });
    expect(b?.exp.kind).toBe('InfixAppExp');
    expect(td.span).toEqual({ start: 0, end: 5 });
  });

  it('gives parenthesized operands spans that include the parentheses', () => {
    const src = '(a + b) * c;';
    const td = parse(src).program?.decs[0] as TopDec;
    const e = (td.dec as ValDec).bindings[0]?.exp as InfixAppExp;
    expect(e.span).toEqual({ start: 0, end: 11 });
    expect(e.left.span).toEqual({ start: 1, end: 6 });
  });
});

describe('patterns', () => {
  it.each([
    ['val x = e', '(val (x e))'],
    ['val _ = e', '(val (_ e))'],
    ['val (a, b) = e', '(val ((, a b) e))'],
    ['val () = e', '(val (() e))'],
    ['val [a, b] = e', '(val ([a b] e))'],
    ['val x :: xs = e', '(val ((:: x xs) e))'],
    ['val SOME x = e', '(val ((SOME x) e))'],
    ['val SOME (a, b) = e', '(val ((SOME (, a b)) e))'],
    ['val Node (l, x, r) = e', '(val ((Node (, l x r)) e))'],
    ['val x :: y :: rest = e', '(val ((:: x (:: y rest)) e))'],
    ['val SOME x :: rest = e', '(val ((:: (SOME x) rest) e))'],
    ['val (x : int) = e', '(val ((: x int) e))'],
    ['val x : int = e', '(val ((: x int) e))'],
    ['val l as x :: xs = e', '(val ((as l (:: x xs)) e))'],
    ['val l : int list as _ = e', '(val ((as l:(list int) _) e))'],
    ['val {name, age = a} = e', '(val ({name=name age=a} e))'],
    ['val {name : string, ...} = e', '(val ({name=(: name string) ...} e))'],
    ['val {x as SOME y} = e', '(val ({x=(as x (SOME y))} e))'],
    ['val {...} = e', '(val ({...} e))'],
    ['val {1 = a, 2 = b} = e', '(val ({1=a 2=b} e))'],
    ['val {+, * = b, ...} = e', '(val ({+=+ *=b ...} e))'],
    ['val {:: : int} = e', '(val ({::=(: :: int)} e))'],
    ['val x : int as y = e', '(val ((as x:int y) e))'],
    ['val op + as y = e', '(val ((as + y) e))'],
    ['val x as (y) = e', '(val ((as x y) e))'],
    ['val ~1 = e', '(val (~1 e))'],
    ['val #"a" = e', '(val (#"a" e))'],
    ['val op :: (x, xs) = e', '(val ((op :: (, x xs)) e))'],
    ['val List.Empty = e', '(val (List.Empty e))'],
  ])('%s', (src, expected) => {
    expect(sexp(src)).toBe(expected);
  });
});

describe('types', () => {
  it.each([
    ['int', 'int'],
    ["'a", "'a"],
    ["''a", "''a"],
    ['int list', '(list int)'],
    ['int list list', '(list (list int))'],
    ["('a, 'b) forkTree", "(forkTree 'a 'b)"],
    ['int * string', '(* int string)'],
    ['int * string * bool', '(* int string bool)'],
    ['int -> int -> int', '(-> int (-> int int))'],
    ['(int -> int) -> int', '(-> (-> int int) int)'],
    ['int * int -> int', '(-> (* int int) int)'],
    ["'a list * 'a -> 'a list", "(-> (* (list 'a) 'a) (list 'a))"],
    ['(int * int) list', '(list (* int int))'],
    ['{name : string, age : int}', '{name:string age:int}'],
    ['{}', '{}'],
    ['int Seq.seq', '(Seq.seq int)'],
    ['unit -> unit', '(-> unit unit)'],
    ['{+ : int, * : bool}', '{+:int *:bool}'],
    ['++', '++'],
    ['int ++', '(++ int)'],
    ['int ++ * bool', '(* (++ int) bool)'],
    ['(int, bool) ++ -> S.++', '(-> (++ int bool) S.++)'],
    ['int ** list', '(list (** int))'],
  ])('%s', (t, expected) => {
    expect(sexp(`type t = ${t}`)).toBe(`(type (t ${expected}))`);
  });

  it('spans a type application from its first argument', () => {
    const r = parse("type t = ('a, 'b) forkTree");
    expect(invariantViolations("type t = ('a, 'b) forkTree", r)).toEqual([]);
    const td = r.program?.decs[0] as TopDec;
    expect((td.dec as TypeDec).bindings[0]?.ty.span).toEqual({ start: 9, end: 26 });
  });
});

describe('declarations', () => {
  it.each([
    ['fun f x = x', '(fun (f (f [x] x)))'],
    ['fun f x y = x', '(fun (f (f [x y] x)))'],
    ['fun f (x, y) = x', '(fun (f (f [(, x y)] x)))'],
    ['fun f [] = 0 | f (x :: xs) = 1', '(fun (f (f [[]] 0) (f [(:: x xs)] 1)))'],
    ['fun f (x : int) : int = x', '(fun (f (f [(: x int)] : int x)))'],
    ['fun f x : int list = [x]', '(fun (f (f [x] : (list int) [x])))'],
    ["fun 'a f (x : 'a) = x", "(fun ['a] (f (f [(: x 'a)] x)))"],
    ['fun f x = g x and g y = f y', '(fun (f (f [x] (g x))) (g (g [y] (f y))))'],
    ['fun f (SOME x) y = x', '(fun (f (f [(SOME x) y] x)))'],
    ['fun op o (f, g) = f', '(fun (o (o [(, f g)] f)))'],
    ['val rec f = fn x => f x', '(val (rec f (fn (=> x (f x)))))'],
    [
      'val rec f = fn x => x and g = fn y => y',
      '(val (rec f (fn (=> x x))) (rec g (fn (=> y y))))',
    ],
    ['val x = 1 and y = 2', '(val (x 1) (y 2))'],
    ["val 'a f = fn (x : 'a) => x", "(val ['a] (f (fn (=> (: x 'a) x))))"],
    ["val ('a, 'b) p = e", "(val ['a 'b] (p e))"],
    ['type t = int', '(type (t int))'],
    ["type 'a pair = 'a * 'a and t = int", "(type (['a] pair (* 'a 'a)) (t int))"],
    ['datatype t = A | B of int', '(datatype (t A B of int))'],
    [
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree",
      "(datatype (['a] tree Empty Node of (* (tree 'a) 'a (tree 'a))))",
    ],
    ["datatype ('a, 'b) t = L of 'a | R of 'b", "(datatype (['a 'b] t L of 'a R of 'b))"],
    [
      'datatype a = A of b and b = B of a | C withtype c = a * b',
      '(datatype (a A of b) (b B of a C) (withtype (c (* a b))))',
    ],
    ['datatype t = datatype List.list', '(datatype t = datatype List.list)'],
    ['datatype t = op A | B', '(datatype (t op A B))'],
    ['exception E', '(exception E)'],
    ['exception E of string and F', '(exception E of string F)'],
    ['exception E = Fail', '(exception E=Fail)'],
    ['local val x = 1 in val y = x end', '(local ((val (x 1))) (val (y x)))'],
    ['open List Int', '(open List Int)'],
    ['infix 5 ++', '(infix 5 ++)'],
    ['infixr 6 @@ ##', '(infixr 6 @@ ##)'],
    ['infix ++', '(infix 0 ++)'],
    ['nonfix +', '(nonfix +)'],
    ['abstype t = T of int with val x = T 1 end', '(abstype (t T of int) with (val (x (T 1))))'],
    ['type ++ = int', '(type (++ int))'],
    ["datatype 'a ++ = A of 'a", "(datatype (['a] ++ A of 'a))"],
    ['infix 01 ++', '(infix 1 ++)'],
    ['infixr 0x9 ++', '(infixr 9 ++)'],
    ['infix ~0 ++', '(infix 0 ++)'],
  ])('%s', (src, expected) => {
    expect(sexp(src)).toBe(expected);
  });

  it('splits top-level declarations with and without semicolons', () => {
    expect(sexp('val x = 1\nval y = 2;;\nfun f x = x;\nf 3;\n')).toBe(
      ['(val (x 1))', '(val (y 2))', '(fun (f (f [x] x)))', '(it (f 3))'].join('\n'),
    );
  });

  it('gives fun bindings and each clause their own name nodes', () => {
    const r = parse('fun f 0 = 1\n  | f n = n');
    const fd = r.program?.decs[0]?.dec as FunDec;
    const b = fd.bindings[0];
    expect(b?.name).toMatchObject({ name: 'f', span: { start: 4, end: 5 } });
    expect(b?.clauses.map((c) => c.name.span)).toEqual([
      { start: 4, end: 5 },
      { start: 16, end: 17 },
    ]);
    expect(new Set([b?.name.id, ...(b?.clauses.map((c) => c.name.id) ?? [])]).size).toBe(3);
  });
});

describe('fixity', () => {
  it('uses the Basis fixities', () => {
    expect(sexpExp('a :: b @ c = d andalso e;')).toBe('(andalso (= (:: a (@ b c)) d) e)');
    expect(sexpExp('f o g o h;')).toBe('(o (o f g) h)');
    expect(sexpExp('a := b before c;')).toBe('(before (:= a b) c)');
    expect(sexpExp('x mod 2 div 3;')).toBe('(div (mod x 2) 3)');
  });

  it('applies infix declarations to later code', () => {
    expect(sexp('infix 5 ++\nval x = a ++ b ++ c')).toBe('(infix 5 ++)\n(val (x (++ (++ a b) c)))');
    expect(sexp('infixr 5 ++\nval x = a ++ b ++ c')).toBe(
      '(infixr 5 ++)\n(val (x (++ a (++ b c))))',
    );
    expect(sexp('infix 7 ++\nval x = a ++ b + c')).toBe('(infix 7 ++)\n(val (x (+ (++ a b) c)))');
    expect(sexp('infix 4 ++\nval x = a ++ b + c')).toBe('(infix 4 ++)\n(val (x (++ a (+ b c))))');
  });

  it('defines infix functions in all three forms', () => {
    expect(sexp('infix 5 ++\nfun x ++ y = x + y')).toBe(
      '(infix 5 ++)\n(fun (++ (infix ++ [(, x y)] (+ x y))))',
    );
    expect(sexp('infix 5 ++\nfun (x ++ y) = x + y')).toBe(
      '(infix 5 ++)\n(fun (++ (infix ++ [(, x y)] (+ x y))))',
    );
    expect(sexp('infix 5 ++\nfun (f ++ g) x = f (g x)')).toBe(
      '(infix 5 ++)\n(fun (++ (infix ++ [(, f g) x] (f (g x)))))',
    );
    expect(sexp('infix 5 ++\nfun op ++ (x, y) = x')).toBe(
      '(infix 5 ++)\n(fun (++ (++ [(, x y)] x)))',
    );
  });

  it('reads a non-infix name in a clause head as a parameter, like SML/NJ', () => {
    expect(sexp('fun x ++ y = x')).toBe('(fun (x (x [++ y] x)))');
  });

  it('uses infix constructors in patterns', () => {
    expect(sexp('infixr 5 :::\ndatatype t = N | ::: of int * t\nfun f (x ::: xs) = x')).toBe(
      '(infixr 5 :::)\n(datatype (t N ::: of (* int t)))\n(fun (f (f [(::: x xs)] x)))',
    );
  });

  it('nonfix removes infix status', () => {
    expect(sexp('nonfix +\nval x = + (1, 2)')).toBe('(nonfix +)\n(val (x (+ (, 1 2))))');
  });

  it('nonfix = makes = an ordinary name, but keeps it the = of a binding', () => {
    expect(sexp('nonfix =\nval x = = (1, 1)\nfun f y = = (y, y)')).toBe(
      '(nonfix =)\n(val (x (= (, 1 1))))\n(fun (f (f [y] (= (, y y)))))',
    );
    expect(sexp('nonfix =\ninfix 4 =\nval x = 1 = 1')).toBe(
      '(nonfix =)\n(infix 4 =)\n(val (x (= 1 1)))',
    );
  });

  it('scopes fixity to let', () => {
    expect(sexp('val a = let infix 5 ++ in x ++ y end\nval b = x ++ y')).toBe(
      '(val (a (let ((infix 5 ++)) (++ x y))))\n(val (b ((x ++) y)))',
    );
  });

  it('exports fixity from the body of local but not from its locals', () => {
    expect(sexp('local infix 5 ++ in infix 6 ** end\nval a = x ++ y\nval b = x ** y')).toBe(
      '(local ((infix 5 ++)) (infix 6 **))\n(val (a ((x ++) y)))\n(val (b (** x y)))',
    );
    expect(sexp('local infix 5 ++ in val c = x ++ y end')).toBe(
      '(local ((infix 5 ++)) (val (c (++ x y))))',
    );
  });

  it('keeps fixity declared in a structure inside it', () => {
    expect(sexp('structure S = struct infix 5 ++ val a = x ++ y end\nval b = x ++ y')).toBe(
      '(structure (S (struct (infix 5 ++) (val (a (++ x y))))))\n(val (b ((x ++) y)))',
    );
  });

  it('exports fixity from an abstype body but not through open', () => {
    expect(sexp('abstype t = T with infix 5 ++ end\nval z = a ++ b')).toBe(
      '(abstype (t T) with (infix 5 ++))\n(val (z (++ a b)))',
    );
    expect(sexp('structure S = struct infix 5 ++ end\nopen S\nval z = a ++ b')).toBe(
      '(structure (S (struct (infix 5 ++))))\n(open S)\n(val (z ((a ++) b)))',
    );
  });

  it('groups mixed associativity to the left with a warning, as SML/NJ does', () => {
    const r = parse('infix 5 ++\ninfixr 5 @@\nval z = a ++ b @@ c');
    expect(r.diagnostics.map((d) => [d.severity, d.code])).toEqual([['warning', 'PARSE_FIXITY']]);
  });
});

describe('modules', () => {
  it.each([
    ['structure S = struct val x = 1 end', '(structure (S (struct (val (x 1)))))'],
    ['structure S : SIG = T', '(structure (S : SIG T))'],
    ['structure S :> SIG = T', '(structure (S :> SIG T))'],
    ['structure S = T :> SIG', '(structure (S (:> T SIG)))'],
    ['structure S = F (T)', '(structure (S (F T)))'],
    ['structure S = F (val x = 1)', '(structure (S (F (struct (val (x 1))))))'],
    ['structure S = F ()', '(structure (S (F (struct ))))'],
    ['structure S = A.B', '(structure (S A.B))'],
    ['structure S = let val x = 1 in T end', '(structure (S (let ((val (x 1))) T)))'],
    ['structure S = struct structure T = U end', '(structure (S (struct (structure (T U)))))'],
    ['structure A = X and B = Y', '(structure (A X) (B Y))'],
    [
      "signature S = sig type 'a t val x : 'a t end",
      "(signature (S (sig (type ['a] t) (val x:(t 'a)))))",
    ],
    [
      'signature S = sig type t = int eqtype u datatype d = A | B exception E of int end',
      '(signature (S (sig (type t=int) (eqtype u) (datatype (d A B)) (exception E of int))))',
    ],
    [
      'signature S = sig structure T : U include V W sharing type T.t = u end',
      '(signature (S (sig (structure T:U) (include V W) (sharing type T.t = u))))',
    ],
    [
      'signature S = T where type t = int and type u = bool',
      '(signature (S (where T (t int) (u bool))))',
    ],
    [
      "signature S = T where type 'a t = 'a list where type u = int",
      "(signature (S (where (where T (['a] t (list 'a))) (u int))))",
    ],
    [
      'signature S = sig datatype t = datatype List.list end',
      '(signature (S (sig (datatype t = datatype List.list))))',
    ],
    [
      'signature S = sig include sig val x : int end end',
      '(signature (S (sig (include (sig (val x:int))))))',
    ],
    ['functor F (X : S) = struct end', '(functor (F (X : S) (struct )))'],
    ['functor F (X : S) :> T = X', '(functor (F (X : S) :> T X))'],
    ['functor F (type t val x : t) = struct end', '(functor (F ((type t) (val x:t)) (struct )))'],
    [
      'local structure A = B in structure C = A end',
      '(local* ((structure (A B))) (structure (C A)))',
    ],
    // SML/NJ: withtype in a datatype spec, functors inside structures and local.
    [
      'signature S = sig datatype t = C of u withtype u = int end',
      '(signature (S (sig (datatype (t C of u) (withtype (u int))))))',
    ],
    [
      'structure A = struct functor F (X : S) = struct end val x = 1 end',
      '(structure (A (struct (functor (F (X : S) (struct ))) (val (x 1)))))',
    ],
    [
      'local functor F (X : S) = X in structure B = F (C) end',
      '(local* ((functor (F (X : S) X))) (structure (B (F C))))',
    ],
    ['structure B = A.F (C)', '(structure (B (A.F C)))'],
    ['structure B = A.In.F (struct end)', '(structure (B (A.In.F (struct ))))'],
  ])('%s', (src, expected) => {
    expect(sexp(src)).toBe(expected);
  });
});

describe('spans and ids', () => {
  it.each([
    'fun f x = x + 1',
    'val x = (1, [2, 3], {a = 4}, #a, (5; 6), let val y = 7 in y end)',
    'fun f (SOME x :: xs as l : int option list) = case x of 0 => (fn y => y) | n => raise Fail "x"',
    'datatype t = A of int * int | B withtype u = t list',
    'structure S :> SIG = struct type t = int fun f (x : t) : t = x end',
    'functor F (X : sig type t end) = struct open X end',
    '1 + 2;',
  ])('%s', (src) => {
    expect(invariantViolations(src, parse(src))).toEqual([]);
  });
});

describe('long chains', () => {
  // Flat code nests deeply in the tree: a andalso (b andalso (c andalso ...)).
  const chain = (sep: string, item = 'x') => Array<string>(20000).fill(item).join(sep);
  it.each([
    ['andalso', `val x = ${chain(' andalso ', 'true')}`],
    ['orelse', `val x = ${chain(' orelse ', 'true')}`],
    ['+', `val x = ${chain(' + ', '1')}`],
    ['::', `val x = ${chain(' :: ', '1')} :: nil`],
    ['application', `val x = f ${chain(' ')}`],
    ['a pattern', `val ${chain(' :: ')} :: nil = e`],
  ])('%s', (_name, src) => {
    const r = parse(src);
    expect(r.diagnostics).toEqual([]);
    expect(r.program?.decs).toHaveLength(1);
    expect(invariantViolations(src, r)).toEqual([]);
  });
});
