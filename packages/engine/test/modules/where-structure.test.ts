/**
 * SML/NJ's `SIG where S = T` (a structure definition)
 * uses it. Expected text is what SML/NJ 110.99.3 prints for the same
 * programs.
 *
 * SML/NJ treats it as defining each type of S's spec as T's type of the same
 * name (so `VEC where E = IntItem` knows E.t = int); a structure matches only
 * when its S has those types ("structure def spec for E not matched"). Values
 * are not compared. Through `:>` (outside functors) the types keep T's names.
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
  r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.smlnjMessage);

/** The source text an error points at. */
const errorText = (src: string, r: CheckResult) =>
  r.diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => src.slice(d.span.start, d.span.end));

const ITEM = 'signature ITEM = sig type t val zero : t end;';
const VEC =
  'signature VEC = sig structure E : ITEM type vec val mk : E.t -> vec val get : vec -> E.t end;';
const INT_ITEM = 'structure IntItem = struct type t = int val zero = 0 end;';
const OTHER = 'structure Other = struct type t = int val zero = 1 val two = 2 end;';
const VEC_BODY = (e: string, t: string) =>
  `struct structure E = ${e} type vec = ${t} list fun mk x = [x] fun get (x :: _) = x | get [] = E.zero end`;
const PRELUDE = [ITEM, VEC, INT_ITEM, OTHER].join('\n');

describe('where S = T', () => {
  it('makes the signature know S’s types (functor result)', () => {
    const r = check(`${PRELUDE}
functor ListImpl (Item : ITEM) :> VEC where E = Item = ${VEC_BODY('Item', 'E.t')};
structure V = ListImpl (IntItem);
val a = V.mk 3;
val b = V.get a;
val c : int = V.get (V.mk 4);
`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'functor', 'ListImpl')).toBe(
      'functor ListImpl(Item: sig type t val zero : t end) : sig structure E : <sig> type vec val mk : E.t -> vec val get : vec -> E.t end',
    );
    expect(printed(r, 'structure', 'V')).toBe('structure V : VEC?');
    expect(printed(r, 'val', 'a')).toBe('V.vec');
    expect(printed(r, 'val', 'b')).toBe('IntItem.t');
    expect(printed(r, 'val', 'c')).toBe('int');
  });

  it('prints the signature as written, without the definition', () => {
    const r = check(`${PRELUDE}
signature V2 = VEC where E = IntItem;
signature V3 = sig structure E : sig eqtype t end end where E = IntItem;
structure D = struct datatype t = A | B end;
signature V4 = sig structure E : sig datatype t = A | B end end where E = D;
`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'signature', 'V2')).toBe(
      'signature V2 = sig structure E : sig type t val zero : t end type vec val mk : E.t -> vec val get : vec -> E.t end',
    );
    expect(printed(r, 'signature', 'V3')).toBe(
      'signature V3 = sig structure E : sig eqtype t end end',
    );
    expect(printed(r, 'signature', 'V4')).toBe(
      'signature V4 = sig structure E : sig datatype t = A | B end end',
    );
  });

  it('names the types through : and :> as SML/NJ does', () => {
    const r = check(`${PRELUDE}
structure W1 :> VEC where E = IntItem = ${VEC_BODY('Other', 'int')};
val a = W1.get (W1.mk 3);
val a2 = W1.E.zero;
val a3 = W1.mk;
structure W3 : VEC where E = IntItem = ${VEC_BODY('Other', 'int')};
val c = W3.E.zero;
val c2 = W3.mk;
structure W5 : VEC where E = IntItem = ${VEC_BODY('struct type t = int val zero = 7 end', 'int')};
val e = W5.mk;
val e2 = W5.E.zero;
functor F (X : ITEM) :> VEC where E = X = ${VEC_BODY('struct type t = X.t val zero = X.zero end', 'E.t')};
structure A = F (IntItem);
val f = A.get (A.mk 3);
functor H (X : ITEM) : VEC where E = X = ${VEC_BODY('X', 'E.t')};
structure B = H (IntItem);
val h = B.mk;
val h2 = B.E.zero;
fun eqt (x : B.E.t, y) = x = y;
`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'structure', 'W1')).toBe('structure W1 : VEC?');
    expect(printed(r, 'val', 'a')).toBe('IntItem.t');
    expect(printed(r, 'val', 'a2')).toBe('IntItem.t');
    expect(printed(r, 'val', 'a3')).toBe('IntItem.t -> W1.vec');
    expect(printed(r, 'val', 'c')).toBe('Other.t');
    expect(printed(r, 'val', 'c2')).toBe('Other.t -> W3.vec');
    expect(printed(r, 'val', 'e')).toBe('W5.E.t -> W5.vec');
    expect(printed(r, 'val', 'e2')).toBe('W5.E.t');
    expect(printed(r, 'val', 'f')).toBe('A.E.t');
    expect(printed(r, 'val', 'h')).toBe('IntItem.t -> B.vec');
    expect(printed(r, 'val', 'h2')).toBe('IntItem.t');
    expect(printed(r, 'val', 'eqt')).toBe('IntItem.t * IntItem.t -> bool');
  });

  it('only shows the spec’s values', () => {
    const r = check(`${PRELUDE}
structure Q :> sig structure E : ITEM end where E = Other = struct structure E = Other end;
val q = Q.E.two;
`);
    // SML/NJ: "unbound variable or constructor: two in path Q.E.two".
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual([
      'UNBOUND_VALUE',
    ]);
  });

  it('a structure whose S has other types does not match', () => {
    const src = `${PRELUDE}
structure W4 : VEC where E = IntItem = ${VEC_BODY('struct type t = bool val zero = true end', 'bool')};
structure D = struct datatype t = A | B end;
signature S7 = sig structure E : sig datatype t = A | B end end where E = D;
structure X7 : S7 = struct structure E = D end;
structure Y7 : S7 = struct structure E = struct datatype t = A | B end end;
`;
    const r = check(src);
    expect(errors(r)).toEqual([
      'structure def spec for E not matched',
      'structure def spec for E not matched',
    ]);
    // SML/NJ reports the whole declaration.
    expect(errorText(src, r).map((t) => t.slice(0, 12))).toEqual(['W4 : VEC whe', 'Y7 : S7 = st']);
  });

  it('only the types S’s spec has, and those T has, are compared', () => {
    const r = check(`${INT_ITEM}
structure Z = struct type t = int type u = bool end;
signature S4 = sig structure A : sig type t type u end end where A = IntItem;
structure X4 : S4 = struct structure A = struct type t = int type u = bool end end;
structure Y4 : S4 = struct structure A = struct type t = string type u = bool end end;
signature SB = sig structure A : sig type t end end where A = Z;
structure Xb : SB = struct structure A = struct type t = int type u = string end end;
`);
    expect(errors(r)).toEqual(['structure def spec for A not matched']);
  });

  it('long names on both sides', () => {
    const r = check(`${ITEM}
${INT_ITEM}
structure P = struct structure Q = IntItem end;
signature T4 = sig structure A : sig structure B : ITEM end end where A.B = P.Q;
structure X4 : T4 = struct structure A = struct structure B = IntItem end end;
val x4 = X4.A.B.zero;
signature T6 = sig structure E : ITEM type vec end where E = P.Q where type vec = int;
structure X6 :> T6 = struct structure E = IntItem type vec = int end;
val x6 = (X6.E.zero, 3 : X6.vec);
`);
    expect(errors(r)).toEqual([]);
    expect(printed(r, 'val', 'x4')).toBe('IntItem.t');
    expect(printed(r, 'val', 'x6')).toBe('IntItem.t * X6.vec');
  });

  it('inside a signature, S = a structure specified earlier', () => {
    const src = `${PRELUDE}
functor H (X : ITEM) : VEC where E = X = ${VEC_BODY('X', 'E.t')};
structure B = H (IntItem);
signature GRID = sig structure E : ITEM structure Vec : VEC where E = E val m : Vec.vec -> E.t end;
structure M1 : GRID = struct structure E = IntItem structure Vec = B fun m v = Vec.get v end;
structure M2 : GRID = struct structure E = struct type t = bool val zero = true end structure Vec = B fun m v = true end;
val m1 = M1.m;
functor Grid (Item : ITEM) :> GRID where E = Item = struct
  structure E : ITEM = Item
  structure Vec : VEC where E = E = H (E)
  fun m v = Vec.get v
end;
structure IM = Grid (IntItem);
val m2 = IM.m (IM.Vec.mk 3);
`;
    const r = check(src);
    expect(errors(r)).toEqual(['structure def spec for E not matched']);
    expect(errorText(src, r)[0]?.slice(0, 10)).toBe('M2 : GRID ');
    expect(printed(r, 'signature', 'GRID')).toBe(
      'signature GRID = sig structure E : sig type t val zero : t end structure Vec : sig structure E : <sig> type vec val mk : E.t -> vec val get : vec -> E.t end val m : Vec.vec -> E.t end',
    );
    expect(printed(r, 'val', 'm1')).toBe('B.vec -> IntItem.t');
    expect(printed(r, 'val', 'm2')).toBe('IntItem.t');
  });

  it('errors in the where itself', () => {
    const src = `${PRELUDE}
signature S1 = sig structure E : ITEM end where F = IntItem;
signature S2 = sig structure E : ITEM end where E = Nope;
signature S3 = sig structure E : ITEM end where E.t = IntItem;
structure P = struct structure Q = IntItem end;
signature S4 = VEC where E = P.Nope;
signature S5 = sig type t end where t = int;
`;
    const r = check(src);
    // In source order (SML/NJ reports `int` before `t`).
    expect(errors(r)).toEqual([
      'unbound left hand side in where (structure): F',
      'unbound structure: Nope',
      'unbound left hand side in where (structure): E.t',
      'unbound structure: Nope in path P.Nope',
      'unbound left hand side in where (structure): t',
      'unbound structure: int',
    ]);
    expect(errorText(src, r)).toEqual(['F', 'Nope', 'E.t', 'P.Nope', 't', 'int']);
  });

  it('defining the same thing twice', () => {
    const r = check(`${PRELUDE}
signature SH = sig structure E : sig type t end end where type E.t = int where E = IntItem;
signature S9 = VEC where E = IntItem where type E.t = int;
signature SI = VEC where E = IntItem where E = Other;
signature SJ = VEC where E = IntItem and E = Other;
signature A5 = sig structure E : sig structure F : sig type t end end end where E = IntItem and E.F = IntItem;
signature V2 = VEC where E = IntItem;
signature V3 = V2 where type E.t = int;
signature V4 = V2 where E = IntItem;
signature A1 = VEC where type E.t = int where type E.t = bool;
signature A2 = VEC where type vec = int and type vec = bool;
signature SL = sig structure E : sig type t end type u end where E = IntItem and type u = int;
`);
    expect(errors(r)).toEqual([
      'redundant where definitions',
      'redundant where definitions',
      'redundant where definitions',
      'redundant where definitions',
      'redundant where definitions',
      'where defn applied to definitional spec',
      'where defn applied to definitional spec',
      'multiple where defs for t',
      'multiple where defs for vec',
    ]);
  });
});
