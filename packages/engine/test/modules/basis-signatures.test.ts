/**
 * The Basis signatures (INTEGER, LIST, ...) and the names SML/NJ prints for
 * signatures and the structures ascribed them. Expected text is SML/NJ
 * 110.99.3's.
 */
import { describe, expect, it } from 'vitest';
import { initialEnv } from '../../src/basis/initial.js';
import { BASIS_SIGNATURES, STRUCTURE_SIGNATURES } from '../../src/basis/signatures.js';
import { check } from '../../src/check/index.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const errors = (src: string) =>
  check(src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => d.smlnjMessage?.split('\n')[0]);
const printed = (src: string) =>
  check(src).bindings.map((b) =>
    ['structure', 'signature', 'functor'].includes(b.kind)
      ? collapse(b.printed)
      : `val ${b.name} : ${b.printed}`,
  );

describe('the Basis signatures', () => {
  it('are bound at top level', () => {
    for (const b of BASIS_SIGNATURES) expect(initialEnv().signatures.has(b.name)).toBe(true);
  });

  it('each Basis structure matches its signature, through : and :>', () => {
    for (const [path, s] of Object.entries(STRUCTURE_SIGNATURES)) {
      if (s.unbound) continue;
      expect([
        path,
        errors(`structure X : ${s.sig} = ${path}; structure Y :> ${s.sig} = ${path};`),
      ]).toEqual([path, []]);
    }
  });

  it('print by their own names, with ? when that name is not bound', () => {
    expect(
      printed(`structure I : INTEGER = Int;
structure L : LIST = List;
structure T : TEXT_IO = TextIO;
structure J :> INTEGER = Int;`),
    ).toEqual([
      'structure I : INTEGER',
      'structure L : LIST_2015?',
      'structure T : TEXT_IO',
      'structure J : INTEGER',
    ]);
    expect(printed('signature X = LIST;')[0]).toMatch(
      /^signature LIST_2015 = sig datatype list = datatype list exception Empty val null/,
    );
  });

  it('values seen through : keep the Basis types; through :> they are abstract', () => {
    expect(
      printed(`structure I : INTEGER = Int;
val x = I.fromInt 3;
structure L : LIST = List;
val l = L.map (fn n => n + 1) [1];
structure J :> INTEGER = Int;
val j = J.fromInt 3;`).filter((p) => p.startsWith('val')),
    ).toEqual(['val x : int', 'val l : int list', 'val j : J.int']);
  });

  it('a Basis structure under another name shows its signature', () => {
    expect(
      printed(`structure I2 = Int;
structure L2 = List;
structure T2 = TextIO;
structure P2 = Control.Print;
structure M2 = Real.Math;
structure C2 = Control;
structure CM2 = CM;`),
    ).toEqual([
      'structure I2 : INTEGER',
      'structure L2 : LIST_2015?',
      'structure T2 : TEXT_IO?',
      'structure P2 : PRINTCONTROL?',
      'structure M2 : MATH_2022?',
      'structure C2 : CONTROL',
      'structure CM2 : CM',
    ]);
    // General has no signature of its own: SML/NJ prints its specs, in order.
    expect(printed('structure G = General;')[0]).toMatch(
      /^structure G : sig type unit = unit type exn = exn exception Bind .* exception Fail of string datatype order = EQUAL \| GREATER \| LESS val ! /,
    );
  });

  it('a functor over a Basis signature prints its replication specs as written', () => {
    expect(
      printed('functor Twice (L : LIST) = struct fun twice f = L.map (L.map f) end;')[0],
    ).toMatch(
      /^functor Twice\(L: sig datatype list = datatype list exception Empty .* end\) : sig val twice : \('a -> 'b\) -> 'a list list -> 'b list list end$/,
    );
  });
});

describe('signature names', () => {
  it('signature B = A binds A itself, which prints under its own name', () => {
    expect(
      printed(`signature A = sig type t end;
signature B = A;
structure S : B = struct type t = int end;`),
    ).toEqual(['signature A = sig type t end', 'signature A = sig type t end', 'structure S : A']);
  });

  it('a structure prints NAME? once NAME means another signature', () => {
    expect(
      printed(`signature A = sig type t end;
structure S : A = struct type t = int end;
signature A = sig end;
structure S2 = S;`).slice(2),
    ).toEqual(['signature A = sig end', 'structure S2 : A?']);
    expect(
      printed(`signature A = sig type t end;
signature B = A;
signature A = sig end;
structure S : B = struct type t = int end;`).slice(3),
    ).toEqual(['structure S : A?']);
  });

  it('where type gives a declared signature its new name, and an anonymous one ?', () => {
    expect(
      printed(`signature A = sig type t end;
structure S : A where type t = int = struct type t = int end;
signature B = A where type t = int;
signature C = B;
structure T : C = S;`).slice(1),
    ).toEqual([
      'structure S : A?',
      'signature B = sig type t = int end',
      'signature B = sig type t = int end',
      'structure T : B',
    ]);
  });

  it('a functor application prints the name of its result signature', () => {
    expect(
      printed(`signature A = sig type t end;
functor F (X : sig end) : A = struct type t = int end;
structure R = F (struct end);`).slice(1),
    ).toEqual(['functor F(X: sig end) : sig type t end', 'structure R : A']);
  });
});
