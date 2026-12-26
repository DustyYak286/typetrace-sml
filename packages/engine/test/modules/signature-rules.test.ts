/**
 * Rules SML/NJ applies to signatures and their specs, in cases the engine
 * once got wrong. Expected messages and printing are SML/NJ 110.99.3's for
 * the same programs.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

/** SML/NJ's text for each error, first line only. */
const errorsOf = (src: string) =>
  check(src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.smlnjMessage?.split('\n')[0]);

const printedOf = (src: string, name: string) =>
  check(src)
    .bindings.filter((b) => b.name === name)
    .map((b) => b.printed.replace(/\s+/g, ' ').trim());

const EQ_REQUIRED = 'operator and operand do not agree [equality type required]';

describe('equality of a datatype spec', () => {
  it('needs every type a constructor carries to admit equality, arguments included', () => {
    expect(
      errorsOf(`signature S = sig datatype t = C of real list end;
structure A :> S = struct datatype t = C of real list end;
val x = A.C [] = A.C [];`),
    ).toEqual([EQ_REQUIRED]);
    expect(
      errorsOf(`signature S2 = sig datatype t = C of (int -> int) option end;
structure B :> S2 = struct datatype t = C of (int -> int) option end;
val q = B.C NONE = B.C NONE;`),
    ).toEqual([EQ_REQUIRED]);
  });

  it('an abstract type in a list does not admit equality; an eqtype does', () => {
    expect(
      errorsOf(`signature S = sig type u datatype t = C of u list end;
functor F (X : S) = struct val w = X.C [] = X.C [] end;`),
    ).toEqual([EQ_REQUIRED]);
    expect(
      errorsOf(`signature S3 = sig eqtype e datatype t = C of e list * e option end;
functor G (X : S3) = struct val w = X.C ([], NONE) = X.C ([], NONE) end;`),
    ).toEqual([]);
  });

  it("a datatype's own parameters and recursive uses still admit equality", () => {
    expect(
      errorsOf(`signature T = sig datatype 'a tree = Leaf | Node of 'a tree list * 'a end;
functor H (X : T) = struct val w = X.Node ([], 1) = X.Leaf end;`),
    ).toEqual([]);
  });
});

describe('type parameters with the same name', () => {
  it('are reported once per repeat, in alphabetical order', () => {
    expect(errorsOf("signature S = sig type ('a,'a) t end;")).toEqual([
      'duplicate type variable name: a',
    ]);
    expect(errorsOf("signature S = sig type ('b,'a,'b,'a) t end;")).toEqual([
      'duplicate type variable name: a',
      'duplicate type variable name: b',
    ]);
    expect(errorsOf("signature S = sig type ('a,'a,'a) t end;")).toEqual([
      'duplicate type variable name: a',
      'duplicate type variable name: a',
    ]);
  });

  it('in eqtype, definitional, datatype specs and the functor (specs) form', () => {
    expect(errorsOf("signature S = sig eqtype (''a,''a) t end;")).toEqual([
      'duplicate type variable name: a',
    ]);
    expect(errorsOf("signature S = sig type ('a,'a) t = 'a end;")).toEqual([
      'duplicate type variable name: a',
    ]);
    expect(
      errorsOf("signature S = sig datatype ('a,'a) t = C of 'a and ('b,'b) u = D end;"),
    ).toEqual(['duplicate type variable name: a', 'duplicate type variable name: b']);
    expect(errorsOf("functor F (type ('a,'a) t) = struct end;")).toEqual([
      'duplicate type variable name: a',
    ]);
  });

  it('in where type, before any other error of the where', () => {
    expect(
      errorsOf(
        "signature S = sig type 'a t end where type ('a,'a) t = 'a and type ('b,'b) u = int;",
      ),
    ).toEqual([
      'duplicate type variable name: a',
      'duplicate type variable name: b',
      'where type definition has wrong arity: t',
      'unbound left hand side in where type: u',
    ]);
    expect(errorsOf("signature S = sig type ('a,'b) t end where type ('a,'a) t = 'a;")).toEqual([
      'duplicate type variable name: a',
    ]);
  });
});

describe('a replicated datatype specifies its constructors', () => {
  const DUP = 'duplicate specifications for variable or constructor C in signature';
  it('so a value, exception or constructor spec of the same name is a duplicate', () => {
    expect(
      errorsOf('datatype t = C; signature S = sig val C : int datatype t = datatype t end;'),
    ).toEqual([DUP]);
    expect(
      errorsOf('datatype t = C; signature S = sig datatype t = datatype t val C : int end;'),
    ).toEqual([DUP]);
    expect(
      errorsOf('datatype t = C; signature S = sig datatype t = datatype t exception C end;'),
    ).toEqual([DUP]);
    expect(
      errorsOf('datatype t = C; signature S = sig datatype u = C datatype t = datatype t end;'),
    ).toEqual([DUP]);
  });

  it('also through include', () => {
    const S5 = 'datatype t = C; signature S5 = sig datatype t = datatype t end;';
    expect(errorsOf(`${S5} signature S6 = sig include S5 val C : int end;`)).toEqual([DUP]);
    expect(errorsOf(`${S5} signature S7 = sig val C : int include S5 end;`)).toEqual([
      'duplicate constructor specifications for C caused by include',
    ]);
  });
});

describe('constructor names a datatype spec may not use', () => {
  it('true, false, nil, ::, ref and it, one error each in alphabetical order', () => {
    expect(errorsOf('signature S = sig datatype t = true | false end;')).toEqual([
      'datatype "t" has forbidden constructor name: "false"',
      'datatype "t" has forbidden constructor name: "true"',
    ]);
    expect(errorsOf('signature S = sig datatype t = ref | nil | it end;')).toEqual([
      'datatype "t" has forbidden constructor name: "it"',
      'datatype "t" has forbidden constructor name: "nil"',
      'datatype "t" has forbidden constructor name: "ref"',
    ]);
    expect(errorsOf('signature S = sig datatype t = A and u = true | it end;')).toEqual([
      'datatype "u" has forbidden constructor name: "it"',
      'datatype "u" has forbidden constructor name: "true"',
    ]);
  });

  it('value and exception specs may use those names', () => {
    const src = `signature S = sig val true : int val it : int val nil : int val ref : int end;
signature S2 = sig exception true exception it exception nil exception ref end;`;
    expect(errorsOf(src)).toEqual([]);
    expect(printedOf(src, 'S2')).toEqual([
      'signature S2 = sig exception true exception it exception nil exception ref end',
    ]);
  });
});

describe('names a datatype spec repeats', () => {
  it("a datatype's own constructors: one error listing them, the one listed first last", () => {
    expect(errorsOf('signature S = sig datatype t = A | B | B | A end;')).toEqual([
      'datatype t has duplicate constructor name(s): B,A',
    ]);
    expect(errorsOf('signature S = sig datatype t = B | A | B | A end;')).toEqual([
      'datatype t has duplicate constructor name(s): A,B',
    ]);
    expect(errorsOf('signature S = sig datatype t = true | true end;')).toEqual([
      'datatype "t" has forbidden constructor name: "true"',
      'datatype "t" has forbidden constructor name: "true"',
      'datatype t has duplicate constructor name(s): true',
    ]);
  });

  it('a constructor of two datatypes: once as a datacon, once as a spec', () => {
    expect(errorsOf('signature S = sig datatype t = A and u = A and v = A end;')).toEqual([
      'duplicate datacon names in datatype declaration: A',
      'duplicate datacon names in datatype declaration: A',
      'duplicate specifications for variable or constructor A in signature',
      'duplicate specifications for variable or constructor A in signature',
    ]);
    expect(errorsOf('signature S = sig datatype t = A | A and u = A end;')).toEqual([
      'datatype t has duplicate constructor name(s): A',
      'duplicate datacon names in datatype declaration: A',
      'duplicate specifications for variable or constructor A in signature',
    ]);
  });

  it('a datatype name: once per repeat, and specified twice only once', () => {
    expect(errorsOf('signature S = sig datatype t = A and t = B and t = C end;')).toEqual([
      'duplicate type names in type declaration: t',
      'duplicate type names in type declaration: t',
      'duplicate specifications for type constructor t in signature',
    ]);
    expect(errorsOf('signature S = sig type t datatype t = A and t = B end;')).toEqual([
      'duplicate type names in type declaration: t',
      'duplicate specifications for type constructor t in signature',
    ]);
  });
});

describe('a type in a spec with the wrong number of arguments', () => {
  it('SML/NJ names it by where it was defined', () => {
    const shapes =
      'structure Shapes = struct datatype shape = Circle of real type area = real end; open Shapes; structure C = Shapes;';
    expect(errorsOf(`${shapes} signature S = sig val all : int shape list end;`)).toEqual([
      'type constructor Shapes.shape given 1 arguments, wants 0',
    ]);
    expect(errorsOf(`${shapes} signature S = sig val total : real C.area end;`)).toEqual([
      'type constructor Shapes.area given 1 arguments, wants 0',
    ]);
    expect(errorsOf("signature S = sig type 'a table val empty : table end;")).toEqual([
      'type constructor table given 0 arguments, wants 1',
    ]);
    expect(errorsOf('signature S = sig structure Q : sig type q end val x : int Q.q end;')).toEqual(
      ['type constructor Q.q given 1 arguments, wants 0'],
    );
  });

  it("a Basis type by SML/NJ's internal name", () => {
    expect(errorsOf('signature S = sig val x : (int, string) option end;')).toEqual([
      'type constructor Assembly.option given 2 arguments, wants 1',
    ]);
    expect(errorsOf('signature S = sig val x : int Int.int end;')).toEqual([
      'type constructor IntImp.int given 1 arguments, wants 0',
    ]);
    expect(errorsOf('signature S = sig val x : int list list list int end;')).toEqual([
      'type constructor int given 1 arguments, wants 0',
    ]);
    expect(errorsOf('datatype option = N; signature S = sig val x : int option end;')).toEqual([
      'type constructor option given 1 arguments, wants 0',
    ]);
  });

  it('a type missing from a structure: unbound in path', () => {
    expect(errorsOf('signature S = sig val x : List.lst end;')).toEqual([
      'unbound type constructor: lst in path List.lst',
    ]);
  });
});

describe('a name in a sharing constraint', () => {
  it('outside the signature is a nonlocal path', () => {
    expect(errorsOf('signature S = sig type t sharing type t = int end;')).toEqual([
      'nonlocal path in type sharing: int',
    ]);
    expect(errorsOf('signature S = sig type t sharing type t = Q.u end;')).toEqual([
      'nonlocal path in type sharing: Q.u',
    ]);
    expect(errorsOf('signature S = sig structure A : sig end sharing A = List end;')).toEqual([
      'nonlocal path in structure sharing: List',
    ]);
  });

  it('missing from a structure spec is unbound in its path', () => {
    expect(errorsOf('signature S = sig structure B : sig end sharing type B.t = B.t end;')).toEqual(
      ['unbound type constructor: t in path B.t', 'unbound type constructor: t in path B.t'],
    );
    expect(
      errorsOf('signature S = sig structure A : sig type t end sharing type A.t = A.B.t end;'),
    ).toEqual(['unbound structure: B in path A.B.t']);
    expect(
      errorsOf(
        'signature S = sig structure A : sig end structure B : sig end sharing A.D = B end;',
      ),
    ).toEqual(['unbound structure: D in path A.D']);
  });
});

describe('types with different arities that share', () => {
  it('SML/NJ compares the first one not specified earliest with each of the others', () => {
    expect(
      errorsOf(
        "signature S = sig type t type 'a u type ('a,'b) v type ('a,'b,'c) w sharing type t = u = v = w end;",
      ),
    ).toEqual([
      'inconsistent arities in type sharing u = v : u has arity 1 and v has arity 2.',
      'inconsistent arities in type sharing u = w : u has arity 1 and w has arity 3.',
      'inconsistent arities in type sharing u = t : u has arity 1 and t has arity 0.',
    ]);
    expect(
      errorsOf("signature S = sig type p type 'x q type ('x,'y) r sharing type q = p = r end;"),
    ).toEqual([
      'inconsistent arities in type sharing q = r : q has arity 1 and r has arity 2.',
      'inconsistent arities in type sharing q = p : q has arity 1 and p has arity 0.',
    ]);
    expect(
      errorsOf(
        "signature S = sig structure A : sig type t end structure B : sig type t end structure C : sig type 'a t end sharing A = B = C end;",
      ),
    ).toEqual(['inconsistent arities in type sharing t = t : t has arity 0 and t has arity 1.']);
  });
});

describe('after a type t = ... spec does not match', () => {
  const sig = `signature S = sig type key = int type 'a entry = key * 'a
  val k : key val e : int entry val g : 'a -> key end;`;
  it("values that mention it are not compared; a definition built on it is the structure's", () => {
    expect(
      errorsOf(`${sig} structure A : S = struct type key = string type 'a entry = key * 'a
  val k = 3 val e = ("a", 1) fun g _ = 1 end;`),
    ).toEqual(['type key does not match definitional specification']);
    expect(
      errorsOf(`${sig} structure B : S = struct type key = string type 'a entry = key * 'a
  val k = "a" val e = (2, 1) fun g _ = "x" end;`),
    ).toEqual([
      'type key does not match definitional specification',
      'value type in structure does not match signature spec',
    ]);
  });

  it('the trace says so', () => {
    const r = check(
      `${sig} structure A : S = struct type key = string type 'a entry = key * 'a val k = "a" val e = ("a", 1) fun g _ = "x" end;`,
      { trace: true },
    );
    const notes = r.traces
      .find((t) => t.title === 'structure A')
      ?.lines.filter((l) => l.rule === 'signature-type')
      .map((l) => l.note);
    expect(notes).toEqual([
      'A defines key like this, which does not match S (see the error)',
      "not compared: S defines entry with a type that did not match, so A's own entry is used",
    ]);
  });
});

describe('a value spec the structure does not satisfy', () => {
  it('is reported when missing, even if its spec mentions a type that did not match', () => {
    expect(errorsOf('structure A : sig type t val x : t end = struct end;')).toEqual([
      'unmatched type specification: t',
      'unmatched value specification: x',
    ]);
    expect(errorsOf('structure A : sig type t exception E of t end = struct end;')).toEqual([
      'unmatched type specification: t',
      'unmatched exception specification: E',
    ]);
    // Present, it is not compared with a spec whose type is missing.
    expect(errorsOf('structure A : sig type t val x : t end = struct val x = 3 end;')).toEqual([
      'unmatched type specification: t',
    ]);
  });

  it('an exception spec is not matched by a value or a constructor, whatever its type', () => {
    expect(errorsOf('structure A : sig exception E end = struct val E = Fail "x" end;')).toEqual([
      'unmatched exception specification: E',
    ]);
    expect(
      errorsOf(
        "structure A : sig type 'a t exception E of int t end = struct type t = int val E = 3 end;",
      ),
    ).toEqual([
      'tycon arity for t does not match specified arity',
      'unmatched exception specification: E',
    ]);
  });
});

describe('trace lines of a value that does not match', () => {
  const notes = (src: string) =>
    check(src)
      .traces.flatMap((t) => t.lines)
      .filter((l) => l.rule === 'signature-match')
      .map((l) => l.note);

  it('say what kind of thing the structure has instead', () => {
    expect(notes('structure A : sig exception E end = struct val E = Fail "x" end;')).toEqual([
      "A's E is an ordinary value, not an exception constructor, so it does not match",
    ]);
    expect(
      notes(`datatype d = E of int;
structure B : sig exception E of int end = struct datatype d = datatype d end;`),
    ).toEqual([
      "B's E is a datatype's constructor, not an exception constructor, so it does not match",
    ]);
    expect(
      notes('structure C : sig datatype t = K end = struct datatype t = J val K = J end;'),
    ).toEqual(["C's K is an ordinary value, not a datatype's constructor, so it does not match"]);
  });

  it('say when the value was not compared because of a type error', () => {
    const unchecked = 'not compared: a type this spec mentions did not match (see the error)';
    expect(notes('structure D : sig type t val x : t end = struct val x = 3 end;')).toEqual([
      unchecked,
    ]);
    expect(
      notes("structure F : sig type 'a t val x : int t end = struct type t = int val x = 3 end;"),
    ).toEqual([unchecked]);
    expect(notes('structure G : sig val x : bool end = struct val x = 3 end;')).toEqual([
      'G defines it with a type that does not match',
    ]);
  });
});

describe('where type on a type shared with another spec', () => {
  const S6 = 'signature S6 = sig type t type u sharing type t = u end where type t = int;';

  it('prints only the spec it was written on as defined', () => {
    expect(printedOf(S6, 'S6')).toEqual([
      'signature S6 = sig type t = int type u sharing type u = t end',
    ]);
    expect(
      printedOf(
        'signature S = sig structure A : sig type t end structure B : sig type t end sharing A = B end where type A.t = int;',
        'S',
      ),
    ).toEqual([
      'signature S = sig structure A : sig type t = int end structure B : sig type t end sharing B = A end',
    ]);
  });

  it('defines the shared spec too', () => {
    const r = check(`${S6}
structure X :> S6 = struct type t = int type u = int end;
val a : X.u = 3;
functor F (A : S6) = struct val x : A.u = 3 end;`);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.bindings.find((b) => b.name === 'a')?.printed).toBe('X.t');
    expect(printedOf(`${S6} functor F (A : S6) = struct val x : A.u = 3 end;`, 'F')).toEqual([
      'functor F(A: sig type t = int type u sharing type u = t end) : sig val x : A.t end',
    ]);
  });

  it('a structure whose shared types differ violates the sharing', () => {
    expect(errorsOf(`${S6} structure Z : S6 = struct type t = int type u = bool end;`)).toEqual([
      'type sharing violation: t # u',
    ]);
    expect(errorsOf(`${S6} structure Z : S6 = struct type t = bool type u = int end;`)).toEqual([
      'type t does not match definitional specification',
    ]);
    const S7 = 'signature S7 = sig type t type u sharing type t = u end where type u = int;';
    expect(errorsOf(`${S7} structure Z : S7 = struct type t = bool type u = int end;`)).toEqual([
      'type sharing violation: t # u',
    ]);
    expect(errorsOf(`${S7} structure Z : S7 = struct type t = bool type u = bool end;`)).toEqual([
      'type u does not match definitional specification',
    ]);
  });

  it('a where type on each of them is accepted; only a structure matching it fails', () => {
    const S8 = `${S6.slice(0, -1)} where type u = string;`;
    expect(errorsOf(S8)).toEqual([]);
    expect(printedOf(S8, 'S6')).toEqual([
      'signature S6 = sig type t = int type u = string sharing type u = t end',
    ]);
    expect(errorsOf(`${S8} structure X :> S6 = struct type t = int type u = string end;`)).toEqual([
      'type sharing violation: t # u',
    ]);
    expect(errorsOf(`${S8} structure X :> S6 = struct type t = int type u = int end;`)).toEqual([
      'type u does not match definitional specification',
    ]);
  });
});

describe("a functor parameter's defined types", () => {
  it('keep their names in the body', () => {
    expect(
      printedOf('functor F (A : sig type t = int end) = struct val x : A.t = 3 end;', 'F'),
    ).toEqual(['functor F(A: sig type t = int end) : sig val x : A.t end']);
    expect(
      printedOf(
        'functor G (A : sig type t end where type t = int) = struct val x : A.t = 3 end;',
        'G',
      ),
    ).toEqual(['functor G(A: sig type t = int end) : sig val x : A.t end']);
  });
});

describe('a structure seen through a replication spec', () => {
  it('prints datatype t = datatype t = ..., by the datatype own name', () => {
    const src = `structure A = struct datatype 'a t = C | D of 'a end;
structure B : sig datatype t = datatype A.t end = struct datatype t = datatype A.t end;
datatype color = Red;
structure F :> sig datatype color = datatype color type k end =
  struct datatype color = datatype color type k = int end;
structure G = F;`;
    expect(printedOf(src, 'B')).toEqual([
      "structure B : sig datatype t = datatype 'a t = C | D of 'a end",
    ]);
    expect(printedOf(src, 'G')).toEqual([
      'structure G : sig datatype color = datatype color = Red type k end',
    ]);
  });
});
