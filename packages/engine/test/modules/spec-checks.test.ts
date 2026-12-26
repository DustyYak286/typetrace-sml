/**
 * Checks SML/NJ makes on signatures and on structures matched against them,
 * in cases the engine once let through. Expected messages are SML/NJ
 * 110.99.3's for the same programs.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

/** SML/NJ's text for each error, first line only. */
const errorsOf = (src: string) =>
  check(src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.smlnjMessage?.split('\n')[0]);

describe('constructors a structure lacks', () => {
  it('are reported for a replicated datatype spec', () => {
    expect(
      errorsOf(`datatype t = C;
structure A : sig datatype t = datatype t end = struct type t = t end;`),
    ).toEqual(['unmatched constructor specification: C']);
    // A value or an exception named C is not the constructor.
    expect(
      errorsOf(`datatype t = C;
structure X4 : sig datatype t = datatype t end = struct type t = t val C = C end;
structure X5 : sig datatype t = datatype t end = struct type t = t exception C end;`),
    ).toEqual(['unmatched constructor specification: C', 'unmatched constructor specification: C']);
  });

  it('are reported for a datatype spec defined by where type', () => {
    expect(
      errorsOf(
        'structure B : sig datatype u = C | D of int end where type u = int = struct type u = int end;',
      ),
    ).toEqual(['unmatched constructor specification: C', 'unmatched constructor specification: D']);
    expect(
      errorsOf(`datatype w = P | Q;
structure B3 : sig datatype u = P | Q end where type u = w = struct type u = w end;
structure B4 : sig datatype u = P | Q end where type u = w = struct datatype u = datatype w end;`),
    ).toEqual(['unmatched constructor specification: P', 'unmatched constructor specification: Q']);
  });

  it('are reported even when the datatype itself does not match', () => {
    expect(errorsOf('structure X1 : sig datatype t = C end = struct end;')).toEqual([
      'unmatched type specification: t',
      'unmatched constructor specification: C',
    ]);
    expect(
      errorsOf(
        'structure Z1 : sig datatype u = C end where type u = int = struct type u = bool end;',
      ),
    ).toEqual([
      'type u does not match definitional specification',
      'unmatched constructor specification: C',
    ]);
    expect(
      errorsOf("structure Z4 : sig datatype 'a t = C end = struct datatype t = D end;"),
    ).toEqual([
      'tycon arity for t does not match specified arity',
      'unmatched constructor specification: C',
    ]);
  });

  it('a constructor that is there is not compared after its datatype failed', () => {
    expect(
      errorsOf("structure X2 : sig datatype 'a t = C end = struct datatype t = C end;"),
    ).toEqual(['tycon arity for t does not match specified arity']);
    expect(
      errorsOf(
        'structure Z3 : sig datatype u = C end where type u = int = struct datatype u = C end;',
      ),
    ).toEqual(['type u does not match definitional specification']);
    // A replicated spec is a fixed type: SML/NJ compares the constructor too.
    expect(
      errorsOf(`datatype t = C;
structure B6 : sig datatype t = datatype t end = struct datatype t = C end;`),
    ).toEqual([
      'type t does not match definitional specification',
      'value type in structure does not match signature spec',
    ]);
  });

  it('are reported once when the datatype check lists them', () => {
    expect(
      errorsOf('structure X3 : sig datatype t = C | D end = struct datatype t = C | E end;'),
    ).toEqual([
      'datatype t does not match specification',
      'unmatched constructor specification: D',
    ]);
  });
});

describe('names specified twice through include', () => {
  const S = 'signature S = sig val x : int end;';
  const U = 'signature U = sig type t val y : t end;';
  const W = 'signature W = sig datatype d = C exception E end;';

  it('a spec after include repeats a name it brought', () => {
    expect(errorsOf(`${S} signature T1 = sig include S val x : bool end;`)).toEqual([
      'duplicate specifications for variable or constructor x in signature',
    ]);
    expect(errorsOf(`${S} signature T6 = sig include S exception x end;`)).toEqual([
      'duplicate specifications for variable or constructor x in signature',
    ]);
    expect(errorsOf(`${U} signature T5 = sig include U type t end;`)).toEqual([
      'duplicate specifications for type constructor t in signature',
    ]);
    expect(
      errorsOf(
        'signature V = sig structure A : sig end end; signature T6 = sig include V structure A : sig end end;',
      ),
    ).toEqual(['duplicate specifications for structure A in signature']);
    expect(errorsOf(`${W} signature T8 = sig include W val C : int end;`)).toEqual([
      'duplicate specifications for variable or constructor C in signature',
    ]);
  });

  it('include repeats a name already specified', () => {
    expect(errorsOf(`${S} signature T2 = sig include S S end;`)).toEqual([
      'duplicate value specifications for x caused by include',
    ]);
    expect(errorsOf(`${S} signature T3 = sig val x : bool include S end;`)).toEqual([
      'duplicate value specifications for x caused by include',
    ]);
    expect(errorsOf(`${W} signature T9 = sig val E : int include W end;`)).toEqual([
      'duplicate constructor specifications for E caused by include',
    ]);
    expect(
      errorsOf(
        'signature V = sig structure A : sig end end; signature T1 = sig structure A : sig end include V end;',
      ),
    ).toEqual(['duplicate specifications for structure A caused by include']);
    expect(errorsOf(`${W} signature T2 = sig datatype d = C include W end;`)).toEqual([
      'duplicate specifications for type d caused by include',
      'duplicate constructor specifications for C caused by include',
    ]);
    expect(
      errorsOf('signature U2 = sig type t = int end; signature E2 = sig type t include U2 end;'),
    ).toEqual(['duplicate specifications for type t caused by include']);
    expect(errorsOf(`${U} signature E4 = sig type 'a t include U end;`)).toEqual([
      'duplicate specifications for type t caused by include',
    ]);
    expect(errorsOf(`${U} signature E8 = sig type t = int include U end;`)).toEqual([
      'duplicate specifications for type t caused by include',
    ]);
  });

  it('an abstract type may be specified again by include: the two are one type', () => {
    const r = check(`${U}
signature T4 = sig type t val z : t include U end;
structure X4 : T4 = struct type t = int val z = 1 val y = true end;
signature E1 = sig type d include sig datatype d = C val w : d end end;
signature E3 = sig eqtype t include U end;`);
    const printed = (name: string) =>
      r.bindings.find((b) => b.name === name)?.printed.replace(/\s+/g, ' ');
    expect(printed('T4')).toBe('signature T4 = sig type t val z : t val y : t end');
    expect(printed('E1')).toBe('signature E1 = sig datatype d = C val w : d end');
    expect(printed('E3')).toBe('signature E3 = sig eqtype t val y : t end');
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.smlnjMessage)).toEqual([
      'value type in structure does not match signature spec\n    name: y\n  spec:   int\n  actual: bool',
    ]);
  });

  it('a type specified twice', () => {
    expect(errorsOf('signature D1 = sig type t type t end;')).toEqual([
      'duplicate specifications for type constructor t in signature',
    ]);
  });
});

describe('structure sharing', () => {
  const S =
    'signature S = sig structure A : sig end structure B : sig type t end structure C : sig type t end sharing A = B = C end;';

  it('shares every type any of the structures has', () => {
    expect(
      errorsOf(`${S}
structure X : S = struct structure A = struct end structure B = struct type t = int end structure C = struct type t = bool end end;
structure Y : S = struct structure A = struct end structure B = struct type t = int end structure C = struct type t = int end end;`),
    ).toEqual(['type sharing violation: B.t # C.t']);
    expect(
      errorsOf(`signature S2 = sig
  structure A : sig type u end
  structure B : sig type t type u end
  structure C : sig type t structure D : sig type v end end
  structure E : sig structure D : sig type v end end
  sharing A = B = C = E
end;
structure Z : S2 = struct
  structure A = struct type u = int end
  structure B = struct type t = int type u = int end
  structure C = struct type t = int structure D = struct type v = int end end
  structure E = struct structure D = struct type v = bool end end
end;`),
    ).toEqual(['type sharing violation: C.D.v # E.D.v']);
  });

  it('prints as sharing, not sharing type', () => {
    const r = check(`${S}
signature S3 = sig structure A : sig type t end structure B : sig type t end sharing A = B sharing type A.t = B.t end;`);
    const printed = (name: string) =>
      r.bindings.find((b) => b.name === name)?.printed.replace(/\s+/g, ' ');
    expect(printed('S')).toBe(
      'signature S = sig structure A : sig end structure B : sig type t end structure C : sig type t end sharing C = B = A end',
    );
    expect(printed('S3')).toBe(
      'signature S3 = sig structure A : sig type t end structure B : sig type t end sharing B = A sharing type B.t = A.t end',
    );
  });

  it('a shared type is named inside each structure that has it', () => {
    const r = check(`signature TWO = sig
  structure A : sig type t val le : t * t -> bool end
  structure B : sig type t val le : t * t -> bool end
  sharing type A.t = B.t
end;
functor Merge (X : TWO) = struct val both = fn (x : X.A.t) => X.B.le (x, x) end;
functor Merge2 (structure A : sig type t end structure B : sig type t end sharing A = B) = struct end;`);
    const printed = (name: string) =>
      r.bindings.find((b) => b.name === name)?.printed.replace(/\s+/g, ' ');
    expect(printed('TWO')).toBe(
      'signature TWO = sig structure A : sig type t val le : t * t -> bool end structure B : sig type t val le : t * t -> bool end sharing type B.t = A.t end',
    );
    // A functor's parameter shows its sharing too.
    expect(printed('Merge')).toBe(
      'functor Merge(X: sig structure A : <sig> structure B : <sig> sharing type B.t = A.t end) : sig val both : X.t -> bool end',
    );
    expect(printed('Merge2')).toBe(
      'functor Merge2(<param>: sig structure A : <sig> structure B : <sig> sharing B = A end) : sig end',
    );
  });
});

describe('sharing and equality', () => {
  const inconsistent = ['inconsistent equality properties in type sharing'];

  it('a datatype that does not admit = cannot share with an eqtype', () => {
    expect(
      errorsOf('signature S1 = sig datatype t = C of real eqtype u sharing type t = u end;'),
    ).toEqual(inconsistent);
    expect(
      errorsOf('signature S2 = sig eqtype u datatype t = C of real sharing type u = t end;'),
    ).toEqual(inconsistent);
    expect(
      errorsOf(
        "signature S8 = sig datatype 'a t = C of 'a -> int eqtype 'a u sharing type t = u end;",
      ),
    ).toEqual(inconsistent);
    expect(
      errorsOf(
        'signature S9 = sig structure A : sig datatype t = C of real end structure B : sig eqtype t end sharing A = B end;',
      ),
    ).toEqual(inconsistent);
    // Through a type shared with both.
    expect(
      errorsOf(
        'signature S10 = sig datatype t = C of real eqtype u type w sharing type t = w sharing type w = u end;',
      ),
    ).toEqual(inconsistent);
  });

  it('other combinations are fine', () => {
    expect(
      errorsOf(`signature S3 = sig type u datatype t = C of real sharing type u = t end;
signature S4 = sig datatype t = C type u sharing type t = u end;
signature S5 = sig eqtype u datatype t = C of int sharing type u = t end;
signature S6 = sig datatype t = A datatype u = B sharing type t = u end;
signature S7 = sig datatype 'a t = C of 'a eqtype 'a u sharing type t = u end;`),
    ).toEqual([]);
  });

  it('specs print as written; the shared type is named by the datatype or eqtype', () => {
    const r = check(`signature S4 = sig datatype t = C type u sharing type t = u end;
signature P1 = sig type u eqtype w sharing type u = w end;
signature P2 = sig eqtype w type u sharing type u = w end;
functor F (X : P1) = struct fun f (a : X.u, b) = a = b end;
functor G (X : S4) = struct fun f (a : X.u, b) = a = b end;
signature S3 = sig type u datatype t = C of real sharing type u = t end;
structure X3 : S3 = struct datatype t = C of real type u = t end;
val x3 = X3.C 1.0;`);
    const printed = (name: string) =>
      r.bindings.find((b) => b.name === name)?.printed.replace(/\s+/g, ' ');
    expect(printed('S4')).toBe('signature S4 = sig datatype t = C type u sharing type u = t end');
    expect(printed('P1')).toBe('signature P1 = sig type u eqtype w sharing type w = u end');
    expect(printed('P2')).toBe('signature P2 = sig eqtype w type u sharing type w = u end');
    expect(printed('F')).toBe(
      'functor F(X: sig type u eqtype w sharing type w = u end) : sig val f : X.w * X.w -> bool end',
    );
    expect(printed('G')).toBe(
      'functor G(X: sig datatype t = C type u sharing type u = t end) : sig val f : X.t * X.t -> bool end',
    );
    expect(printed('x3')).toBe('X3.t');
  });
});
