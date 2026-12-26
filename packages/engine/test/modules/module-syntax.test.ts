/**
 * SML/NJ's module syntax beyond SML '97 that programs may meet:
 * `withtype` in a signature's datatype spec, and functors declared inside
 * structures (and `local`), applied by a long name. Expected text is SML/NJ
 * 110.99.3's for the same programs.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';
import { traceText } from '../infer/helpers.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Every binding's printed text (`val x : t` for values), in order. */
const printedAll = (src: string) =>
  check(src).bindings.map((b) =>
    b.kind === 'val' ? `val ${b.name} : ${b.printed}` : collapse(b.printed),
  );

/** SML/NJ's text for each error, first line only. */
const errorsOf = (src: string) =>
  check(src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.smlnjMessage?.split('\n')[0]);

describe('withtype in a datatype spec', () => {
  it('specifies the abbreviation after the datatypes', () => {
    expect(
      printedAll(`signature S = sig datatype 'a t = C of 'a u | N withtype 'a u = 'a * 'a t end;
structure A :> S = struct datatype 'a t = C of 'a u | N withtype 'a u = 'a * 'a t end;
val x = A.C (1, A.N);
val y : int A.u = (2, x);`),
    ).toEqual([
      "signature S = sig datatype 'a t = C of 'a u | N type 'a u = 'a * 'a t end",
      'structure A : S',
      'val x : int A.t',
      'val y : int A.u',
    ]);
  });

  it('with several abbreviations', () => {
    expect(
      printedAll('signature S = sig datatype t = C of u withtype u = int and v = bool end;'),
    ).toEqual(['signature S = sig datatype t = C of u type u = int type v = bool end']);
  });

  it('is a definition the structure must match', () => {
    const sig = 'signature S = sig datatype t = C of u withtype u = int end;';
    expect(
      errorsOf(`${sig} structure A : S = struct datatype t = C of int type u = int end;`),
    ).toEqual([]);
    expect(
      errorsOf(`${sig} structure A : S = struct datatype t = C of int type u = bool end;`),
    ).toEqual(['type u does not match definitional specification']);
  });

  it('decides equality through the abbreviation', () => {
    const prog = (ty: string) => `signature S = sig datatype t = C of u withtype u = ${ty} end;
structure A :> S = struct datatype t = C of ${ty} type u = ${ty} end;
val same = A.C [] = A.C [];`;
    expect(errorsOf(prog('int list'))).toEqual([]);
    expect(errorsOf(prog('real list'))).toEqual([
      'operator and operand do not agree [equality type required]',
    ]);
  });

  it('needs distinct type variables', () => {
    expect(errorsOf("signature S = sig datatype t = C withtype ('a, 'a) u = 'a end;")).toEqual([
      'duplicate type variable name: a',
    ]);
  });
});

describe('a functor declared inside a structure', () => {
  it('prints as <fctsig> and is applied by its long name', () => {
    expect(
      printedAll(`structure Make = struct
  functor Pair (X : sig type t val x : t end) : sig type u val y : u end =
    struct type u = X.t * X.t val y = (X.x, X.x) end
  val version = 1
end;
structure P = Make.Pair (struct type t = int val x = 3 end);
val p = P.y;`),
    ).toEqual([
      'structure Make : sig functor Pair : <fctsig> val version : int end',
      'structure P : sig type u = int * int val y : u end',
      'val p : P.u',
    ]);
  });

  it('lists an and group last first, and the functors before the structures', () => {
    expect(
      printedAll(`structure Two = struct
  functor F (X : sig end) = struct val a = 1 end
  and G (Y : sig type t end) = struct type v = Y.t list end
  structure H = G (struct type t = bool end)
end;
structure L = Two.G (struct type t = string end);`),
    ).toEqual([
      'structure Two : sig functor G : <fctsig> functor F : <fctsig> structure H : <sig> end',
      'structure L : sig type v = string list end',
    ]);
  });

  it('in local, at top level and inside a structure', () => {
    expect(
      printedAll(`local functor Count (X : sig val n : int end) = struct val next = X.n + 1 end
in structure C = Count (struct val n = 41 end) end;
structure B = struct local functor F (X : sig end) = struct val q = 1 end in structure C = F (struct end) end end;`),
    ).toEqual([
      'structure C : sig val next : int end',
      'structure B : sig structure C : <sig> end',
    ]);
  });

  it('is brought into scope by open', () => {
    expect(
      printedAll(`structure A = struct functor F (X : sig end) = struct val a = 1 end end;
structure Q = struct open A structure R = F (struct end) end;
open A;
structure M = F (struct end);`).slice(1),
    ).toEqual([
      'structure Q : sig functor F : <fctsig> structure R : <sig> end',
      'structure M : sig val a : int end',
    ]);
  });

  it("in a functor's body", () => {
    expect(
      printedAll(`functor Outer (X : sig end) = struct functor Inner (Y : sig end) = struct val z = 0 end end;
structure O = Outer (struct end);
structure I = O.Inner (struct end);`),
    ).toEqual([
      'functor Outer(X: sig end) : sig functor Inner : <fctsig> end',
      'structure O : sig functor Inner : <fctsig> end',
      'structure I : sig val z : int end',
    ]);
  });

  it('is hidden by a signature, and must exist where it is named', () => {
    const make = 'structure Make = struct functor Id (X : sig end) = X val version = 1 end;';
    expect(
      errorsOf(`${make} structure Hidden : sig val version : int end = Make;
structure Gone = Hidden.Id (struct end);`),
    ).toEqual(['unbound functor: Id in path Hidden.Id']);
    expect(errorsOf(`${make} structure N = Make.Idd (struct end);`)).toEqual([
      'unbound functor: Idd in path Make.Idd',
    ]);
    expect(errorsOf(`${make} structure N = Maker.Id (struct end);`)).toEqual([
      'unbound structure: Maker in path Maker.Id',
    ]);
    expect(errorsOf('structure N = Nope (struct end);')).toEqual(['unbound functor: Nope']);
  });
});

describe("a functor declared in a functor's body", () => {
  it("gets the argument's types when the outer functor is applied", () => {
    const outer = `functor Outer (X : sig type t val x : t end) =
  struct functor Inner (Y : sig val y : X.t end) : sig val z : X.t list end =
    struct val z = [X.x, Y.y] end end;
structure O = Outer (struct type t = int val x = 3 end);`;
    // SML/NJ still names them by the parameter inside the structure.
    expect(
      printedAll(`${outer}
structure I = O.Inner (struct val y = 4 end);
val z = I.z;
val w = I.z = [4];`).slice(2),
    ).toEqual(['structure I : sig val z : X.t list end', 'val z : int list', 'val w : bool']);
    expect(check(`${outer} structure J = O.Inner (struct val y = "a" end);`).diagnostics).toEqual([
      expect.objectContaining({
        message: "y has type string in the argument of O.Inner, but O.Inner's parameter says int",
        smlnjMessage: expect.stringContaining('spec:   int'),
      }),
    ]);
  });

  it('keeps the parameter type named as the argument names it', () => {
    expect(
      errorsOf(`functor Outer (X : sig type t end) =
  struct functor Inner (Y : sig val y : X.t end) = struct end end;
structure Str = struct type t = string end;
structure O = Outer (Str);
structure J = O.Inner (struct val y = 1 end);`),
    ).toEqual(['value type in structure does not match signature spec']);
  });

  it("names the outer body's new types <resultStr>, and they are new at each application", () => {
    const outer = `functor Outer (X : sig end) = struct
  datatype d = D structure S = struct datatype e = E end
  functor Inner (Y : sig end) = struct val v = D val w = S.E datatype f = F val x = F end
end;
structure O1 = Outer (struct end);
structure O2 = Outer (struct end);
structure I = O1.Inner (struct end);`;
    expect(printedAll(`${outer} val v = I.v;`).slice(3)).toEqual([
      'structure I : sig val v : <resultStr>.d val w : <resultStr>.S.e datatype f = F val x : <resultStr>.f end',
      'val v : O1.d',
    ]);
    expect(errorsOf(`${outer} val ok = [I.v, O1.D];`)).toEqual([]);
    expect(errorsOf(`${outer} val bad = [I.v, O2.D];`)).toEqual([
      'operator and operand do not agree [tycon mismatch]',
    ]);
  });
});

describe('the trace of a functor applied to a structure written in place', () => {
  const lastLine = (src: string, title: string) => {
    const t = check(src, { trace: true }).traces.find((x) => x.title === title);
    return t ? traceText(t).at(-1) : undefined;
  };
  const pair = `functor Pair (X : sig type t val x : t end) = struct val y = (X.x, X.x) end;`;

  it('shows a type its argument only renames as that type, as SML/NJ does', () => {
    expect(
      lastLine(`${pair} structure P = Pair (struct type t = int val x = 3 end);`, 'structure P'),
    ).toBe('(11) P.y : int * int  [functor-argument] from 6,10');
  });

  it('and one with no name as ?.t', () => {
    expect(
      lastLine(
        `${pair} structure Q = Pair (struct type t = int * bool val x = (3, true) end);`,
        'structure Q',
      ),
    ).toBe('(14) Q.y : ?.t * ?.t  [functor-argument] from 9,13');
  });

  it('through a functor declared inside a structure', () => {
    expect(
      lastLine(
        `structure M = struct ${pair} end; structure P = M.Pair (struct type t = int val x = 3 end);`,
        'structure P',
      ),
    ).toBe('(11) P.y : int * int  [functor-argument] from 6,10');
  });
});

describe('a type of a functor argument written in place, in a message', () => {
  it('shows as the type it renames, as SML/NJ shows it', () => {
    const [d] = check(`signature ORD = sig type t val compare : t * t -> order end;
functor F (K : ORD) :> sig type 'a table val empty : 'a table val insert : 'a table * (K.t * 'a) -> 'a table end =
  struct type 'a table = (K.t * 'a) list val empty = [] fun insert (d, kv) = kv :: d end;
structure S = F (struct type t = string val compare = String.compare end);
val bad = S.insert (S.empty, (1, 1));`).diagnostics;
    expect(d?.smlnjMessage).toContain("operator domain: 'Z S.table * (string * 'Z)");
    expect(d?.message).toContain("string * 'a");
  });
});
