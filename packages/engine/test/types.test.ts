import { describe, expect, it } from 'vitest';
import {
  arrow,
  arrows,
  con,
  normalizeTypeString,
  parseTypeTerm,
  printScheme,
  printType,
  printTypeTerm,
  record,
  rigid,
  tuple,
  tvar,
  TypeNamer,
  unitType,
  SourceFile,
  TYCONS,
  intType,
  listOf,
  realType,
  stringType,
  typeEquals,
} from '../src/index.js';

describe('printTypeTerm / parseTypeTerm round trip', () => {
  const cases = [
    'int',
    'int -> int',
    "('a * 'b -> 'b) -> 'b -> 'a list -> 'b",
    "'a list * 'a list -> 'a list",
    "('a -> 'b) -> 'a list -> 'b list",
    'int * int -> int',
    '(int -> int) list',
    '(int * string) list list',
    "('a,'b) forkTree -> int",
    "''a * ''a -> bool",
    '?.X1 list ref',
    'unit -> unit',
    '{age:int, name:string} -> string',
    "'a tree -> int",
    'Seq.t -> int',
    "('a -> 'b) * ('c -> 'a) -> 'c -> 'b",
    'int * (int * int) -> int',
    '(int -> int) -> int',
  ];
  for (const c of cases) {
    it(c, () => {
      expect(printTypeTerm(parseTypeTerm(c))).toBe(c);
    });
  }

  it('reads SML/NJ tuple records as tuples', () => {
    expect(printTypeTerm(parseTypeTerm('{1:int, 2:string}'))).toBe('int * string');
  });

  it('drops redundant parentheses', () => {
    expect(printTypeTerm(parseTypeTerm('(int) -> ((int list))'))).toBe('int -> int list');
    expect(printTypeTerm(parseTypeTerm("'a -> ('b -> 'c)"))).toBe("'a -> 'b -> 'c");
  });

  it('rejects garbage', () => {
    expect(() => parseTypeTerm('int ->')).toThrow();
    expect(() => parseTypeTerm('(int, int)')).toThrow();
  });
});

describe('normalizeTypeString', () => {
  it('renames type variables in order of appearance', () => {
    expect(normalizeTypeString("'b -> 'a -> 'b")).toBe("'a -> 'b -> 'a");
    expect(normalizeTypeString("''z * 'q -> bool")).toBe("''a * 'b -> bool");
  });
  it('renames SML/NJ dummy types', () => {
    expect(normalizeTypeString('?.X7 list * ?.X3')).toBe('?.X1 list * ?.X2');
  });
  it('treats alpha-equivalent types as equal', () => {
    expect(normalizeTypeString("('x * 'y -> 'y) -> 'y -> 'x list -> 'y")).toBe(
      normalizeTypeString("('a * 'b -> 'b) -> 'b -> 'a list -> 'b"),
    );
  });
});

describe('printType', () => {
  it('prints arrows, tuples and applications with SML/NJ precedence', () => {
    const a = tvar(10);
    const b = tvar(11);
    const foldr = arrows(arrow(tuple([a, b]), b), b, listOf(a), b);
    expect(printType(foldr)).toBe("('a * 'b -> 'b) -> 'b -> 'a list -> 'b");
  });

  it('keeps names stable across lines with a shared namer', () => {
    const namer = new TypeNamer();
    expect(printType(arrow(tvar(5), tvar(6)), { namer })).toBe("'a -> 'b");
    expect(printType(tvar(6), { namer })).toBe("'b");
    expect(namer.toRecord()).toEqual({ 5: "'a", 6: "'b" });
  });

  it('prints equality variables, rigid variables, unit and records', () => {
    expect(printType(arrow(tuple([tvar(1, true), tvar(1, true)]), con(TYCONS.bool)))).toBe(
      "''a * ''a -> bool",
    );
    expect(printType(arrow(rigid(3, "'x"), rigid(3, "'x")))).toBe("'x -> 'x");
    expect(printType(arrow(unitType, unitType))).toBe('unit -> unit');
    expect(
      printType(
        record([
          { label: 'name', type: stringType },
          { label: 'age', type: intType },
        ]),
      ),
    ).toBe('{age:int, name:string}');
    expect(printType(record([{ label: 'x', type: realType }], 99))).toBe('{x:real, ...}');
  });

  it("names variables after 'z as SML/NJ does: 'ba, 'bb, ...", () => {
    const vars = Array.from({ length: 30 }, (_, i) => tvar(100 + i));
    expect(printType(tuple(vars.slice(24)))).toBe("'a * 'b * 'c * 'd * 'e * 'f");
    expect(printType(tuple(vars)).split(' * ').slice(24)).toEqual([
      "'y",
      "'z",
      "'ba",
      "'bb",
      "'bc",
      "'bd",
    ]);
  });

  it('prints value-restricted variables as SML/NJ dummies', () => {
    const r = con(TYCONS.ref, [listOf(tvar(4))]);
    expect(printScheme({ quantified: [], body: r }, { dummies: new Set([4]) })).toBe(
      '?.X1 list ref',
    );
  });
});

describe('SourceFile', () => {
  const f = new SourceFile('fun shout x = x ^ "!"\nval n = shout 5\n');
  it('locates offsets', () => {
    expect(f.locate(0)).toEqual({ line: 1, column: 1 });
    expect(f.locate(22)).toEqual({ line: 2, column: 1 });
    expect(f.locate(36)).toEqual({ line: 2, column: 15 });
    expect(f.offsetOf({ line: 2, column: 15 })).toBe(36);
  });
  it('formats spans like SML/NJ', () => {
    expect(f.formatSpan({ start: 26, end: 37 })).toBe('2.5-2.16');
  });
});

describe('printType with display aliases', () => {
  it('prints a type written through an abbreviation by its name', () => {
    const viaIntOrd = { ...intType, alias: { name: 't', path: ['IntOrd'], args: [] } };
    expect(printType(arrow(tuple([viaIntOrd, viaIntOrd]), viaIntOrd))).toBe(
      'IntOrd.t * IntOrd.t -> IntOrd.t',
    );
  });

  it('prints alias arguments, renaming variables consistently', () => {
    const a = tvar(0);
    const stack = { ...listOf(a), alias: { name: 't', path: ['ListStack'], args: [a] } };
    expect(printType(arrow(tuple([a, stack]), stack))).toBe(
      "'a * 'a ListStack.t -> 'a ListStack.t",
    );
  });

  it('ignores the alias for equality', () => {
    const viaItree = { ...listOf(intType), alias: { name: 'itree', path: [], args: [] } };
    expect(printType(viaItree)).toBe('itree');
    expect(typeEquals(viaItree, listOf(intType))).toBe(true);
  });
});
