/**
 * What the SML/NJ REPL prints for module declarations, in cases the engine
 * once printed differently. Expected text is SML/NJ 110.99.3's.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Every module binding's printed text, in order. */
const printedAll = (src: string) =>
  check(src)
    .bindings.filter((b) => ['structure', 'signature', 'functor'].includes(b.kind))
    .map((b) => collapse(b.printed));

describe('a replicated datatype in a structure', () => {
  it("prints under the datatype's own name", () => {
    expect(
      printedAll(`structure A = struct datatype t = C | D of int end;
structure B = struct datatype u = datatype A.t val x = C end;
structure Op = struct datatype t = Z datatype u = datatype A.t end;`).slice(1),
    ).toEqual([
      'structure B : sig datatype t = C | D of int val x : A.t end',
      'structure Op : sig datatype t = Z datatype t = C | D of int end',
    ]);
  });

  it('also through a transparent signature or a functor; :> makes a new one', () => {
    expect(
      printedAll(`structure A = struct datatype t = C | D of int end;
structure X : sig datatype u = C | D of int end = struct datatype u = datatype A.t end;
structure Y :> sig datatype u = C | D of int end = struct datatype u = datatype A.t end;
functor F (X : sig end) = struct datatype u = datatype A.t end;
structure R = F (struct end);`).slice(1),
    ).toEqual([
      'structure X : sig datatype t = C | D of int end',
      'structure Y : sig datatype u = C | D of int end',
      'functor F(X: sig end) : sig type u end',
      'structure R : sig datatype t = C | D of int end',
    ]);
  });

  it('with its parameters', () => {
    expect(
      printedAll(`datatype 'a l = N | K of 'a;
structure L = struct datatype m = datatype l val k = K end;`),
    ).toEqual(["structure L : sig datatype 'a l = K of 'a | N val k : 'a -> 'a l end"]);
  });
});

describe('a name bound twice in one declaration', () => {
  it('prints both bindings, in order', () => {
    expect(
      printedAll(
        'structure A = struct val x = 1 end and B = struct val y = 2 end and A = struct val z = 3 end;',
      ),
    ).toEqual([
      'structure A : sig val x : int end',
      'structure B : sig val y : int end',
      'structure A : sig val z : int end',
    ]);
    expect(printedAll('signature A = sig val x : int end and A = sig val x : bool end;')).toEqual([
      'signature A = sig val x : int end',
      'signature A = sig val x : bool end',
    ]);
    expect(
      printedAll(
        'functor F (X : sig end) = struct val x = 1 end and F (X : sig end) = struct val x = true end;',
      ),
    ).toEqual([
      'functor F(X: sig end) : sig val x : int end',
      'functor F(X: sig end) : sig val x : bool end',
    ]);
  });

  it('also in the body of a local; the last one stays bound', () => {
    const r =
      check(`local in structure C = struct val x = 1 end structure C = struct val x = true end end;
functor F (X : sig end) = struct val x = 1 end and F (X : sig end) = struct val x = true end;
structure D = F (struct end);
val q = (C.x, D.x);`);
    expect(
      r.bindings.filter((b) => b.kind === 'structure').map((b) => collapse(b.printed)),
    ).toEqual([
      'structure C : sig val x : int end',
      'structure C : sig val x : bool end',
      'structure D : sig val x : bool end',
    ]);
    expect(r.bindings.find((b) => b.name === 'q')?.printed).toBe('bool * bool');
  });
});

describe('the order of a structure with local or abstype inside', () => {
  it("keeps a local's body in order", () => {
    expect(
      printedAll(`structure K = struct local val a = 1 in
  val x = a type t = int val y = 2 datatype d = D exception E end end;`),
    ).toEqual([
      'structure K : sig val x : int type t = int val y : int datatype d = D exception E end',
    ]);
  });

  it("lists an abstype's body first, then its own types last first", () => {
    expect(
      printedAll(`structure G = struct val a = 0
  abstype t = T and u = U of t withtype w = int
  with val x = T type q = int exception Ex datatype z = Z end
  val b = 1 end;`),
    ).toEqual([
      'structure G : sig val a : int val x : t type q = int exception Ex datatype z = Z type w = int type u type t val b : int end',
    ]);
    expect(
      printedAll(`structure G = struct abstype t = T
  with type q = int and r = bool val (a, b) = (1, 2) exception E and F fun f x = x end end;`),
    ).toEqual([
      "structure G : sig type r = bool type q = int val a : int val b : int exception F exception E val f : 'a -> 'a type t end",
    ]);
  });
});

describe('the type variables of a value spec', () => {
  it("are named in SML/NJ's order, not as written", () => {
    expect(
      printedAll(`signature S = sig
  val f : 'b -> 'a
  val g : ('b * 'c -> 'c) -> ('a -> 'b) -> 'c -> 'a list -> 'c
  val h : 'z * 'a -> 'z
  val p : 'c -> 'a * 'b
  val q : 'a * 'b -> 'c * 'd
  val t : 'd * 'c * 'b * 'a -> unit
  val v : 'b list * 'a -> 'c * 'b
  val e : ''b * 'a -> ''b
  val r : {b : 'b, a : 'a} -> ('b * 'a) list
end;`),
    ).toEqual([
      "signature S = sig val f : 'a -> 'b val g : ('a * 'c -> 'c) -> ('b -> 'a) -> 'c -> 'b list -> 'c val h : 'b * 'a -> 'b val p : 'a -> 'b * 'c val q : 'a * 'b -> 'c * 'd val t : 'a * 'b * 'c * 'd -> unit val v : 'c list * 'a -> 'b * 'c val e : ''b * 'a -> ''b val r : {a:'b, b:'a} -> ('a * 'b) list end",
    ]);
  });

  it('also through an ascription, in a functor parameter and in a mismatch', () => {
    expect(
      printedAll(`structure B : sig val h : 'z * 'a -> 'z end = struct fun h (x, y) = x end;
structure C :> sig val h : 'z * 'a -> 'z end = struct fun h (x, y) = x end;
functor F (X : sig val q : 'b * 'a -> 'b end) = struct end;`),
    ).toEqual([
      "structure B : sig val h : 'b * 'a -> 'b end",
      "structure C : sig val h : 'b * 'a -> 'b end",
      "functor F(X: sig val q : 'b * 'a -> 'b end) : sig end",
    ]);
    const [d] = check(
      "structure D : sig val h : 'z * 'a -> 'z end = struct fun h (x : int, y) = x end;",
    ).diagnostics;
    expect(d?.message).toBe(
      "h in D has type int * 'a -> int, which is less general than the signature's h : 'b * 'a -> 'b",
    );
    expect(d?.smlnjMessage).toContain("spec:   'b * 'a -> 'b");
  });

  it('an inferred type keeps the order its variables occur in', () => {
    expect(printedAll('structure E = struct fun h (x, y) = x end;')).toEqual([
      "structure E : sig val h : 'a * 'b -> 'a end",
    ]);
  });

  it("the Basis's signatures print as SML/NJ's", () => {
    const sig = (name: string, v: string) =>
      check(`signature X = ${name};`)
        .bindings[0]?.printed.split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith(`val ${v} :`));
    expect(sig('GENERAL', 'o')).toBe("val o : ('a -> 'c) * ('b -> 'a) -> 'b -> 'c");
    expect(sig('OPTION', 'compose')).toBe(
      "val compose : ('a -> 'c) * ('b -> 'a option) -> 'b -> 'c option",
    );
    expect(sig('LIST', 'foldMapl')).toBe(
      "val foldMapl : ('a * 'c -> 'c) -> ('b -> 'a) -> 'c -> 'b list -> 'c",
    );
    expect(sig('LIST_PAIR', 'map')).toBe(
      "val map : ('a * 'b -> 'c) -> 'a list * 'b list -> 'c list",
    );
  });
});

describe('an abbreviation from outside, in a signature or structure', () => {
  it('prints by the shortest name that still means it there', () => {
    expect(
      printedAll(`structure Shapes = struct type area = real end;
signature S3 = sig val total : Shapes.area end;
open Shapes;
signature S4 = sig val total : Shapes.area end;
structure X3 = struct val y : Shapes.area = 1.0 end;`).slice(1),
    ).toEqual([
      'signature S3 = sig val total : Shapes.area end',
      'signature S4 = sig val total : area end',
      'structure X3 : sig val y : area end',
    ]);
  });

  it('not by a name the signature or structure itself binds', () => {
    expect(
      printedAll(`structure Shapes = struct type area = real end;
open Shapes;
structure X4 = struct type area = int val y : Shapes.area = 1.0 end;
signature S5 = sig type area val total : Shapes.area end;
signature S7 = sig structure A : sig type area val t : Shapes.area end end;`).slice(1),
    ).toEqual([
      'structure X4 : sig type area = int val y : Shapes.area end',
      'signature S5 = sig type area val total : Shapes.area end',
      'signature S7 = sig structure A : sig type area val t : Shapes.area end end',
    ]);
    const char = check('signature X = CHAR;').bindings[0]?.printed ?? '';
    expect(char).toContain('val fromString : String.string -> char option');
  });
});
