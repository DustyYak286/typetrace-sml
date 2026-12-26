/**
 * Modules through the whole checker (inference's core elaborates the bodies).
 * Expected text is what SML/NJ prints for the same programs.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';
import type { CheckResult } from '../../src/contracts/result.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function printed(r: CheckResult, kind: string, name: string): string {
  const b = r.bindings.find((x) => x.kind === kind && x.name === name);
  if (!b) throw new Error(`no ${kind} ${name}`);
  return collapse(b.printed);
}

const errors = (r: CheckResult) =>
  r.diagnostics.filter((d) => d.severity === 'error').map((d) => [d.code, d.smlnjMessage]);

const KEY = 'signature KEY = sig type t val compare : t * t -> order end;';
const TABLE = `signature TABLE = sig
  type key
  type 'a entry = key * 'a
  type 'a table
  val empty : 'a table
  val add : 'a entry * 'a table -> 'a table
end;`;
const TABLE_BODY = `struct
  type key = K.t
  type 'a entry = key * 'a
  type 'a table = 'a entry list
  val empty = []
  fun add (e, t) = e :: t
end`;
const TABLE_RESULT =
  "type 'a entry = key * 'a type 'a table val empty : 'a table val add : 'a entry * 'a table -> 'a table end";

describe('functor results', () => {
  const r = check(`${KEY}
${TABLE}
functor Table (K : KEY) :> TABLE where type key = K.t = ${TABLE_BODY};
functor Table2 (K : KEY) :> TABLE = ${TABLE_BODY};
functor Table3 (K : KEY) : TABLE = ${TABLE_BODY};
structure IntTable = Table (struct type t = int val compare = Int.compare end);
val t1 = IntTable.add ((3, "three"), IntTable.empty);
`);

  it('a where type defines a type that earlier definitions use', () => {
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 't1')).toBe('string IntTable.table');
    expect(printed(r, 'structure', 'IntTable')).toBe('structure IntTable : TABLE?');
  });

  it('print the result signature, not the body', () => {
    const param = 'sig type t val compare : t * t -> order end';
    expect(printed(r, 'functor', 'Table')).toBe(
      `functor Table(K: ${param}) : sig type key = K.t ${TABLE_RESULT}`,
    );
    expect(printed(r, 'functor', 'Table2')).toBe(
      `functor Table2(K: ${param}) : sig type key ${TABLE_RESULT}`,
    );
    // Transparent ascription too: SML/NJ shows the signature's abstract types.
    expect(printed(r, 'functor', 'Table3')).toBe(
      `functor Table3(K: ${param}) : sig type key ${TABLE_RESULT}`,
    );
  });

  it("name the parameter's types by the parameter and the type's own name", () => {
    const s = check(`
functor Pick (X : sig type t structure K : sig type k val f : k -> t end end) = struct val g = X.K.f end;
functor Open (type t structure A : sig type t val x : t end val z : t) = struct val y = (A.x, z) end;
functor Nest (X : sig type t val compare : t * t -> order end) =
  struct structure Inner = struct val c = X.compare end val d = X.compare end;
`);
    expect(errors(s)).toEqual([]);
    expect(printed(s, 'functor', 'Pick')).toBe(
      'functor Pick(X: sig type t structure K : <sig> end) : sig val g : X.k -> X.t end',
    );
    expect(printed(s, 'functor', 'Open')).toBe(
      'functor Open(<param>: sig type t structure A : <sig> val z : t end) : sig val y : t * t end',
    );
    expect(printed(s, 'functor', 'Nest')).toBe(
      'functor Nest(X: sig type t val compare : t * t -> order end) : sig structure Inner : <sig> val d : X.t * X.t -> order end',
    );
  });
});

describe('functor arguments', () => {
  const r = check(`
structure Monoid = struct type t = int val unit = 0 end;
functor Twice (M : sig type t val unit : t end) = struct val pair = (M.unit, M.unit) end;
structure P = Twice (struct type t = int val unit = 0 end);
val p = P.pair;
structure Q = Twice (Monoid);
val q = Q.pair;
`);

  it('an argument written in place has no name, so its abbreviations print expanded', () => {
    expect(printed(r, 'val', 'p')).toBe('int * int');
  });

  it("a named argument's abbreviations keep their names", () => {
    expect(printed(r, 'val', 'q')).toBe('Monoid.t * Monoid.t');
  });

  it('abbreviations from an argument or application written in place print as ?.t', () => {
    const s = check(`
functor Fn (M : sig type t val u : t end) = struct fun f (x : M.t) = [x] end;
structure A = Fn (struct type t = int * bool val u = (0, true) end);
val a = A.f;
signature COLL = sig type 'a t val empty : 'a t val add : 'a * 'a t -> 'a t end;
structure ListColl : COLL = struct type 'a t = 'a list val empty = [] fun add (x, xs) = x :: xs end;
functor Counted (C : COLL) = struct
  type 'a t = int * 'a C.t
  val empty = (0, C.empty)
  fun add (x, (n, c)) = (n + 1, C.add (x, c))
end;
structure CC = Counted (Counted (ListColl) : COLL);
val c = CC.add ("x", CC.empty);
`);
    expect(errors(s)).toEqual([]);
    expect(printed(s, 'val', 'a')).toBe('?.t -> ?.t list');
    expect(printed(s, 'val', 'c')).toBe('int * string ?.t');
  });
});

describe('abbreviations that no name reaches any more', () => {
  it('print as ?.p, or expanded when they only rename a type without arguments', () => {
    const r = check(`
type s = int * int; val v : s = (1, 2); type s = bool; val w1 = v;
type n = int; val m : n = 1; type n = bool; val w2 = m;
local type p = int list in fun mk (x : int) : p = [x] end; val w3 = mk;
structure K = struct local type p = int * int in fun mk (x : int) : p = (x, x) end end;
val w4 = K.mk;
`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 'w1')).toBe('?.s');
    expect(printed(r, 'val', 'w2')).toBe('int');
    expect(printed(r, 'val', 'w3')).toBe('int -> ?.p');
    expect(printed(r, 'val', 'w4')).toBe('int -> ?.K.p');
  });
});

describe('signatures', () => {
  it('name types inside a nested structure spec relative to it, one level deep', () => {
    const r = check(
      'signature OUTER = sig type u structure A : sig type a val p : a * u structure B : sig type t end val q : B.t end val v : A.B.t end;',
    );
    expect(printed(r, 'signature', 'OUTER')).toBe(
      'signature OUTER = sig type u structure A : sig type a val p : a * u structure B : <sig> val q : B.t end val v : A.B.t end',
    );
  });

  it("an opaque structure's definitions are in terms of its abstract types", () => {
    const r = check(`
signature PAIR = sig type key type 'a entry = key * 'a val mk : key -> int entry end;
structure S :> PAIR = struct type key = int type 'a entry = key * 'a fun mk k = (k, 0) end;
val e = S.mk;
fun ok (k : S.key) = (S.mk k : S.key * int);
fun leak (k : S.key) = (S.mk k : int * int);
`);
    expect(printed(r, 'val', 'e')).toBe('S.key -> int S.entry');
    expect(printed(r, 'val', 'ok')).toBe('S.key -> S.key * int');
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(1);
    expect(r.diagnostics[0]?.smlnjMessage).toMatch(/^expression does(?:n't| not) match constraint/);
  });

  it('a where type the structure does not satisfy is one error, not one per value', () => {
    const r = check(`
signature KEY = sig type key val compare : key * key -> order end;
structure IntKey : KEY where type key = string = struct type key = int val compare = Int.compare end;
`);
    expect(errors(r)).toEqual([
      ['SIG_TYPE_DEF', 'type key does not match definitional specification'],
    ]);
    expect(r.diagnostics[0]?.message).toBe(
      'IntKey defines key as int, but KEY (with its where type) says it is string',
    );
  });
});

describe('names of types reached through functor applications', () => {
  const r = check(`
signature ORD = sig type t val le : t * t -> bool end;
signature PQ = sig structure Elem : ORD type pq val empty : pq val insert : Elem.t * pq -> pq val min : pq -> Elem.t option end;
functor ListPQ (O : ORD) :> PQ where type Elem.t = O.t = struct
  structure Elem = O
  type pq = O.t list
  val empty = []
  fun insert (x, xs) = x :: xs
  fun min [] = NONE
    | min (x :: _) = SOME x
end;
structure IntOrd = struct type t = int fun le (a : int, b) = a <= b end;
structure P = ListPQ (IntOrd);
val m1 = P.min (P.insert (3, P.empty));
functor Merge2 (structure A : ORD structure B : ORD sharing type A.t = B.t) = struct val f = fn (x : A.t) => B.le (x, x) end;
structure M2 = Merge2 (structure A = IntOrd structure B = IntOrd);
val f2 = M2.f;
signature COLL = sig type 'a t val empty : 'a t val add : 'a * 'a t -> 'a t end;
structure ListColl : COLL = struct type 'a t = 'a list val empty = [] fun add (x, xs) = x :: xs end;
functor Counted (C : COLL) = struct
  type 'a t = int * 'a C.t
  val empty = (0, C.empty)
  fun add (x, (n, c)) = (n + 1, C.add (x, c))
end;
structure CL = Counted (ListColl);
functor Pair (structure L : COLL structure R : COLL) = struct
  local open L in fun left x = add (x, empty) end
  fun right x = R.add (x, R.empty)
end;
structure PR = Pair (structure L = ListColl structure R = CL);
val pl = PR.left 1;
val prr = PR.right true;
`);

  it("a type the result defines with where type is the argument's type (SML/NJ 110.99)", () => {
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 'm1')).toBe('IntOrd.t option');
  });

  it("an argument's types keep the names of the structures they come from", () => {
    expect(printed(r, 'val', 'f2')).toBe('IntOrd.t -> bool');
    expect(printed(r, 'val', 'pl')).toBe('int ListColl.t');
    expect(printed(r, 'val', 'prr')).toBe('bool CL.t');
  });
});

describe('messages for signature errors', () => {
  it('a sharing constraint the argument breaks is a sharing violation', () => {
    const r = check(`
signature ORD = sig type t val compare : t * t -> order end;
functor F (structure A : ORD structure B : ORD sharing type A.t = B.t) = struct end;
structure Bad = F (structure A = struct type t = int val compare = Int.compare end
                   structure B = struct type t = string val compare = String.compare end);
`);
    expect(errors(r)).toEqual([['SIG_TYPE_DEF', 'type sharing violation: A.t # B.t']]);
    expect(r.diagnostics[0]?.message).toBe(
      "F's parameter says A.t and B.t are the same type, but the argument of F has A.t = int and B.t = string",
    );
  });

  it('an implementation that is less general than the spec says so', () => {
    const r = check(`
signature S = sig val f : 'a -> 'a list end;
structure B : S = struct fun f (x : int) = [x] end;
`);
    expect(errors(r)).toEqual([
      [
        'SIG_VALUE_TYPE',
        "value type in structure does not match signature spec\n    name: f\n  spec:   'a -> 'a list\n  actual: int -> int list",
      ],
    ]);
    expect(r.diagnostics[0]?.message).toBe(
      "f in B has type int -> int list, which is less general than S's f : 'a -> 'a list",
    );
    expect(r.diagnostics[0]?.detail).toMatch(
      /^S promises f : 'a -> 'a list for every type 'a, but B's f only works when it is int\. A possible fix/,
    );
  });
});

describe("SML/NJ's text for a value that does not match its spec", () => {
  const smlnj = (src: string) => errors(check(src)).map((e) => e[1]);

  it("names the structure's own types as SML/NJ does before the structure exists", () => {
    expect(
      smlnj(`signature S = sig type 'a t val f : 'a -> 'a t end;
structure B : S = struct type 'a t = 'a list fun f (x : int) = [x] end;
signature D = sig datatype d = X | Y of int end;
structure C : D = struct datatype d = X | Y of string end;`),
    ).toEqual([
      "value type in structure does not match signature spec\n    name: f\n  spec:   'a -> 'a ?.B.t\n  actual: int -> int list",
      'value type in structure does not match signature spec\n    name: Y\n  spec:   int -> ?.C.d\n  actual: string -> ?.C.d',
    ]);
  });

  it('an argument written in place: a type that renames one without arguments prints as it', () => {
    const r = check(`functor MkTree (O : sig type t val lt : t * t -> bool end) = struct end;
structure StringTree = MkTree (struct type t = string val lt = op < end);`);
    expect(errors(r).map((e) => e[1])).toEqual([
      'value type in structure does not match signature spec\n    name: lt\n  spec:   string * string -> bool\n  actual: int * int -> bool',
    ]);
    expect(r.diagnostics[0]?.message).toBe(
      "lt has type int * int -> bool in the argument of MkTree, but MkTree's parameter says string * string -> bool",
    );
  });
});

describe('after a type with the wrong number of parameters', () => {
  // SML/NJ goes on to check values whose spec mentions the type, with the type
  // as its error type [E], which matches anything but a spec's type variable.
  const errorsOf = (src: string) => errors(check(src)).map((e) => e[1]?.split('\n')[0]);

  it("a value of type 'a -> 'a does not match 'a -> 'a t: two errors", () => {
    expect(
      errorsOf(`signature S = sig type 'a t val f : 'a -> 'a t end;
structure A : S = struct type t = int fun f x = x end;`),
    ).toEqual([
      'tycon arity for t does not match specified arity',
      'value type in structure does not match signature spec',
    ]);
  });

  it('values that fit the error type are not reported', () => {
    expect(
      errorsOf(`signature S = sig type t val f : t -> t end;
structure A : S = struct type ('a, 'b) t = 'a * 'b fun f (x : int) = x end;`),
    ).toEqual(['tycon arity for t does not match specified arity']);
    expect(
      errorsOf(`signature S = sig type 'a t val f : int t -> int end;
structure A : S = struct type t = int fun f (x : int) = x end;`),
    ).toEqual(['tycon arity for t does not match specified arity']);
  });
});

describe("types from another structure keep that structure's name", () => {
  const r = check(`
signature ORD = sig type t val le : t * t -> bool end;
structure IntOrd = struct type t = int fun le (a : int, b) = a <= b end;
structure S : ORD = IntOrd;
val q1 = S.le;
structure S2 : sig structure E : sig type t = int val le : t * t -> bool end end = struct structure E = IntOrd end;
val q2 = S2.E.le;
structure R5 :> ORD where type t = int = IntOrd;
val q3 = R5.le;
functor H1 (O : ORD) :> ORD where type t = O.t = O;
structure R1 = H1 (IntOrd);
val z1 = R1.le;
functor H2 (O : ORD) :> sig type t = int val le : t * t -> bool end = IntOrd;
structure R2 = H2 (IntOrd);
val z2 = R2.le;
functor H3 (O : ORD) :> sig structure E : sig type t type u val f : t -> u end end where type E.t = O.t =
  struct structure E = struct type t = O.t type u = bool fun f _ = true end end;
structure R3 = H3 (IntOrd);
val z3 = R3.E.f;
signature PQ = sig structure Elem : ORD type pq val min : pq -> Elem.t option end;
structure S1 :> PQ where type Elem.t = int =
  struct structure Elem = IntOrd type pq = int list fun min [] = NONE | min (x :: _) = SOME x end;
functor H (X : PQ where type Elem.t = int) = struct val m = X.min end;
structure H1 = H (S1);
val a11 = H1.m;
`);

  it('through : (transparent)', () => {
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 'q1')).toBe('IntOrd.t * IntOrd.t -> bool');
    expect(printed(r, 'val', 'q2')).toBe('IntOrd.t * IntOrd.t -> bool');
  });

  it('through :> outside a functor, a defined type takes the new name', () => {
    expect(printed(r, 'val', 'q3')).toBe('R5.t * R5.t -> bool');
  });

  it("through :> in a functor body, a defined type is the structure's own type", () => {
    expect(printed(r, 'val', 'z1')).toBe('IntOrd.t * IntOrd.t -> bool');
    expect(printed(r, 'val', 'z2')).toBe('IntOrd.t * IntOrd.t -> bool');
    expect(printed(r, 'val', 'z3')).toBe('R3.E.t -> R3.E.u');
  });

  it("a type the parameter defines is the argument's type", () => {
    expect(printed(r, 'val', 'a11')).toBe('S1.pq -> S1.Elem.t option');
  });
});

describe('types :> makes in a nested place', () => {
  const r = check(`
structure R13 = struct structure E :> sig type t val x : t end = struct type t = int list val x = [] end end;
val z13 = R13.E.x;
structure R16 = struct structure E :> sig type t val x : t end where type t = int = struct type t = int val x = 1 end end;
val z16 = R16.E.x;
structure R20 = struct structure E :> sig type t val x : t end = struct type t = int list val x = [] end val w = E.x end;
structure R25 :> sig structure E : sig type t val x : t end val y : E.t list end =
  struct structure E = struct type t = int val x = 1 end val y = [1] end;
val z25 = R25.y;
`);

  it('are named by the ascribed structure alone, so outside they print with ?', () => {
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 'z13')).toBe('?.E.t');
    // A definition that only renames a type without arguments prints as that type.
    expect(printed(r, 'val', 'z16')).toBe('int');
    expect(printed(r, 'val', 'z25')).toBe('?.R25.t list');
  });

  it('print by where they are inside the structure', () => {
    expect(printed(r, 'structure', 'R20')).toBe(
      'structure R20 : sig structure E : <sig> val w : E.t end',
    );
    expect(printed(r, 'structure', 'R25')).toBe(
      'structure R25 : sig structure E : <sig> val y : E.t list end',
    );
  });
});

describe('what each functor application makes new', () => {
  it('not the placeholder type of a value the value restriction kept', () => {
    const r = check(`functor F (X : sig end) = struct val r = ref [] end;
structure A = F (struct end);
structure B = F (struct end);
val x = A.r = B.r;
val y = A.r;`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'structure', 'A')).toBe('structure A : sig val r : ?.X1 list ref end');
    expect(printed(r, 'val', 'x')).toBe('bool');
    expect(printed(r, 'val', 'y')).toBe('?.X1 list ref');
  });

  it('the datatypes of the body, also hidden ones', () => {
    const r = check(`functor G (X : sig end) = struct datatype t = C val c = C end;
structure GA = G (struct end);
structure GB = G (struct end);
val z = GA.c = GB.c;
functor H (X : sig end) = struct local datatype t = C in val x = C end end;
structure HA = H (struct end);
structure HB = H (struct end);
val q = HA.x = HB.x;`);
    expect(errors(r).map((e) => e[0])).toEqual(['ARG_MISMATCH', 'ARG_MISMATCH']);
  });
});

describe('a functor without a result signature, as SML/NJ prints it', () => {
  // SML/NJ shows each type the body declares as `type t`, and names those
  // types in values by the body's own name, <resultStr>.
  const r = check(`functor F1 (X : sig end) = struct datatype t = C end;
functor F2 (X : sig type t end) = struct datatype u = C of X.t | D val c = C val d = D end;
functor F3 (X : sig end) = struct type t = int val x : t = 3 end;
functor F4 (X : sig end) = struct type 'a t = 'a list val e : int t = [] end;
functor F5 (X : sig end) = struct exception E of int exception F end;
functor F6 (X : sig end) = struct structure S = struct datatype u = D val d = D end val d2 = S.d end;
functor F7 (X : sig type t end) = struct type u = X.t val f = fn (x : u) => x end;
functor F10 (X : sig end) = struct datatype t = C of real end;
functor F11 (X : sig end) = struct local datatype t = C in val x = C end end;
functor F12 (X : sig end) = struct datatype t = C type u = t * t val p : u = (C, C) end;
functor T (X : sig end) = struct exception E of int datatype t = C exception F of t end;
structure A2 = F2 (struct type t = int end);
val a2 = A2.c;
structure A6 = F6 (struct end);
structure A12 = F12 (struct end);
val a12 = A12.p;
structure TA = T (struct end);
functor Q (X : sig end) : sig datatype t = C val x : t end = struct datatype t = C val x = C end;
structure QA = Q (struct end);
functor R (X : sig type t end) = struct structure S = struct datatype u = D of X.t end val d = S.D end;
structure RA = R (struct type t = int end);`);

  it('the functor', () => {
    expect(errors(r)).toEqual([]);
    const f = (name: string, param: string, body: string) =>
      expect(printed(r, 'functor', name)).toBe(`functor ${name}(X: ${param}) : ${body}`);
    f('F1', 'sig end', 'sig type t end');
    f('F2', 'sig type t end', 'sig type u val c : X.t -> <resultStr>.u val d : <resultStr>.u end');
    f('F3', 'sig end', 'sig type t val x : <resultStr>.t end');
    f('F4', 'sig end', "sig type 'a t val e : int <resultStr>.t end");
    f('F5', 'sig end', 'sig exception E of int exception F end');
    f('F6', 'sig end', 'sig structure S : <sig> val d2 : <resultStr>.S.u end');
    f('F7', 'sig type t end', 'sig type u val f : <resultStr>.u -> <resultStr>.u end');
    f('F10', 'sig end', 'sig type t end');
    f('F11', 'sig end', 'sig val x : <resultStr>.t end');
    f('F12', 'sig end', 'sig type t type u val p : <resultStr>.u end');
    f('T', 'sig end', 'sig exception E of int type t exception F of <resultStr>.t end');
    f('R', 'sig type t end', 'sig structure S : <sig> val d : X.t -> <resultStr>.S.u end');
  });

  it('its applications', () => {
    expect(printed(r, 'structure', 'A2')).toBe(
      'structure A2 : sig datatype u = C of X.t | D val c : X.t -> <resultStr>.u val d : <resultStr>.u end',
    );
    expect(printed(r, 'val', 'a2')).toBe('int -> A2.u');
    expect(printed(r, 'structure', 'A6')).toBe(
      'structure A6 : sig structure S : <sig> val d2 : <resultStr>.S.u end',
    );
    expect(printed(r, 'structure', 'A12')).toBe(
      'structure A12 : sig datatype t = C type u = t * t val p : <resultStr>.u end',
    );
    expect(printed(r, 'val', 'a12')).toBe('A12.u');
    expect(printed(r, 'structure', 'TA')).toBe(
      'structure TA : sig exception E of int datatype t = C exception F of <resultStr>.t end',
    );
    expect(printed(r, 'structure', 'RA')).toBe(
      'structure RA : sig structure S : <sig> val d : X.t -> <resultStr>.S.u end',
    );
    // With a result signature, the result's own names.
    expect(printed(r, 'structure', 'QA')).toBe('structure QA : sig datatype t = C val x : t end');
  });
});

describe("a functor application names the parameter's types as the functor does", () => {
  it('X.t, even for X.A.t, or t for functor F (specs)', () => {
    const r = check(`signature ORD = sig type t val le : t * t -> bool end;
signature TWO = sig structure A : ORD structure B : ORD sharing type A.t = B.t end;
structure IntOrd = struct type t = int fun le (a : int, b) = a <= b end;
functor Merge (X : TWO) = struct val both = fn (x : X.A.t, y) => X.B.le (x, y) end;
structure M = Merge (struct structure A = IntOrd structure B = IntOrd end);
functor Merge2 (structure A : ORD structure B : ORD sharing type A.t = B.t) = struct val f = fn (x : A.t) => B.le (x, x) end;
structure M2 = Merge2 (structure A = IntOrd structure B = IntOrd);`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'structure', 'M')).toBe('structure M : sig val both : X.t * X.t -> bool end');
    expect(printed(r, 'structure', 'M2')).toBe('structure M2 : sig val f : t -> bool end');
  });
});

describe('a structure with types hidden in local', () => {
  it('prints them as SML/NJ does: ?.A.t', () => {
    const r = check(`structure A = struct local datatype t = C in val x = C end end;
val z = A.x;
structure B = struct structure In = struct local datatype u = D in val y = D end end val w = In.y end;
structure P = struct local datatype 'a t = C of 'a in val x = C 3 val f = fn (C n) => n end end;
structure Q = struct datatype t = C local datatype t = D in val d = D end val c = C end;
structure R = struct local datatype t = C in datatype u = E of t end end;`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'structure', 'A')).toBe('structure A : sig val x : ?.A.t end');
    expect(printed(r, 'val', 'z')).toBe('?.A.t');
    expect(printed(r, 'structure', 'B')).toBe(
      'structure B : sig structure In : <sig> val w : ?.B.In.u end',
    );
    expect(printed(r, 'structure', 'P')).toBe(
      "structure P : sig val x : int ?.P.t val f : 'a ?.P.t -> 'a end",
    );
    expect(printed(r, 'structure', 'Q')).toBe(
      'structure Q : sig datatype t = C val d : ?.Q.t val c : t end',
    );
    expect(printed(r, 'structure', 'R')).toBe('structure R : sig datatype u = E of ?.R.t end');
  });

  it('and abbreviations', () => {
    const r = check(`structure A = struct local type t = int * int in val x : t = (1, 2) end end;
structure B = struct local type t = int in val x : t = 1 end end;
structure C = struct type t = int * int local type t = bool * bool in val y : t = (true, true) end val z : t = (1, 2) end;
structure D = struct local type 'a t = 'a list in val x : int t = [] end end;`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'structure', 'A')).toBe('structure A : sig val x : ?.A.t end');
    expect(printed(r, 'structure', 'B')).toBe('structure B : sig val x : int end');
    expect(printed(r, 'structure', 'C')).toBe(
      'structure C : sig type t = int * int val y : ?.C.t val z : t end',
    );
    expect(printed(r, 'structure', 'D')).toBe('structure D : sig val x : int ?.D.t end');
  });
});

describe('a datatype spec defined by where type', () => {
  it('prints as datatype t = datatype ..., without its constructors', () => {
    const r = check(`signature S = sig datatype t = C end where type t = int;
signature S2 = sig datatype t = C | D of int val x : t end where type t = bool;
signature S3 = sig datatype 'a t = C of 'a end where type 'a t = 'a list;
signature S4 = sig datatype t = C end where type t = int * int;
structure IntItem = struct type t = int end;
signature S5 = sig datatype t = C end where type t = IntItem.t;
signature U1 = sig datatype u = C end where type u = IntItem.t;
datatype color = Red | Green;
signature S6 = sig datatype t = Red | Green end where type t = color;
signature S8 = sig structure A : sig datatype t = C end end where type A.t = int;
structure Q = struct datatype d = A | B type a = int list end;
signature T1 = sig datatype t = C end where type t = Q.d;
signature U3 = sig datatype d = C end where type d = Q.d;
signature T3 = sig datatype t = C end where type t = {x : int, y : bool};
signature T5 = sig datatype t = C end where type t = unit;
signature T6 = sig datatype t = C end where type t = Q.a;
signature T7 = sig datatype t = C end where type t = string list;`);
    expect(errors(r)).toEqual([]);
    const sig = (name: string, body: string) =>
      expect(printed(r, 'signature', name)).toBe(`signature ${name} = sig ${body} end`);
    sig('S', 'datatype t = datatype int');
    sig('S2', 'datatype t = datatype bool val x : t');
    sig('S3', 'datatype t = datatype list');
    sig('S4', 'datatype t = datatype {1,2}');
    // SML/NJ names the type by itself when it has the spec's name.
    sig('S5', 'datatype t = datatype t');
    sig('U1', 'datatype u = datatype IntItem.t');
    sig('S6', 'datatype t = datatype color');
    sig('S8', 'structure A : sig datatype t = datatype int end');
    sig('T1', 'datatype t = datatype Q.d');
    sig('U3', 'datatype d = datatype d');
    sig('T3', 'datatype t = datatype {x,y}');
    sig('T5', 'datatype t = datatype unit');
    sig('T6', 'datatype t = datatype Q.a');
    sig('T7', 'datatype t = datatype list');
  });
});

describe('a structure names a type it binds by that name', () => {
  it('also one it got by open or from another structure', () => {
    const r =
      check(`structure Color = struct datatype color = Red | Green fun next Red = Green | next Green = Red end;
structure P1 = struct open Color val all = [Red, Green] end;
structure P2 = struct structure C = Color val x = C.Red end;
structure P3 = struct type color = Color.color val x = Color.Red end;
structure P4 = struct datatype color = datatype Color.color val x = Color.Red end;
structure Geo = struct type point = real * real val origin : point = (0.0, 0.0) end;
structure G = Geo;
structure G2 = struct open Geo val o2 = origin end;
structure G3 = struct type point = real * real val o3 : Geo.point = (1.0, 1.0) end;`);
    expect(errors(r)).toEqual([]);
    const s = (name: string, body: string) =>
      expect(printed(r, 'structure', name)).toBe(`structure ${name} : sig ${body} end`);
    s('P1', 'datatype color = Green | Red val next : color -> color val all : color list');
    s('P2', 'structure C : <sig> val x : Color.color');
    s('P3', 'type color = color val x : color');
    s('P4', 'datatype color = Green | Red val x : color');
    s('G', 'type point = real * real val origin : point');
    s('G2', 'type point = real * real val origin : point val o2 : point');
    s('G3', 'type point = real * real val o3 : point');
  });
});
