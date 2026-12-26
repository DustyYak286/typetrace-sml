/**
 * Core-language cases where the engine must accept, reject and print exactly
 * what SML/NJ 110.99.3 does. Every expectation here was recorded from SML/NJ
 * (the headline of each error is its `smlnjMessage`'s first line).
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { pipelineAvailable, typesOf } from './helpers.js';

/** "error CODE: SML/NJ's headline" for each diagnostic, in order. */
const report = (src: string): string[] =>
  check(`${src}\n`).diagnostics.map(
    (d) => `${d.severity} ${d.code}: ${(d.smlnjMessage ?? '').split('\n')[0]}`,
  );

const headlines = (src: string): string[] =>
  check(`${src}\n`)
    .diagnostics.map((d) => (d.smlnjMessage ?? '').split('\n')[0] ?? '')
    .sort();

describe.runIf(pipelineAvailable())('equality reaches the unknown fields of a record', () => {
  // A record type with fields still unknown ({a:''Y; ''Z}) must admit
  // equality in every field found later, not only in those already known.
  const REJECTED = [
    'fun f x = (#a x, x = x, x : {a:int, b:real})',
    'fun f x = (x = x, #a x, x : {a:int, b:int -> int})',
    'fun f x = (#a x, x = x, x : {a:int, b:real list})',
  ];
  for (const src of REJECTED)
    it(`rejects ${src}`, () => {
      expect(headlines(src)).toEqual([
        'expression does not match constraint [equality type required]',
        'unresolved flex record',
      ]);
      expect(typesOf(check(`${src}\n`))).toEqual({});
    });

  const ACCEPTED: readonly [string, string][] = [
    [
      'fun f x = (#a x, x = x, x : {a:int, b:int})',
      '{a:int, b:int} -> int * bool * {a:int, b:int}',
    ],
    [
      'fun f x = (x = x, #a x, x : {a:int, b:string list})',
      '{a:int, b:string list} -> bool * int * {a:int, b:string list}',
    ],
  ];
  for (const [src, type] of ACCEPTED)
    it(`accepts ${src}`, () => {
      expect(report(src)).toEqual([]);
      expect(typesOf(check(`${src}\n`))).toEqual({ f: type });
    });
});

/** SML/NJ's headlines for the errors of each source (sorted). */
const REJECTIONS: readonly [string, readonly string[]][] = [
  // Names declared twice in one declaration (CORE-02).
  ['datatype t = A and u = A', ['duplicate datacon names in datatype declaration: A']],
  ['datatype t = A and t = B', ['duplicate type names in type declaration: t']],
  ['datatype t = A withtype t = int', ['duplicate type names in type declaration: t']],
  [
    'datatype t = A withtype u = int and u = bool and t = int',
    ['duplicate type names in type declaration: t', 'duplicate type names in type declaration: u'],
  ],
  [
    'datatype t = A and t = A',
    [
      'duplicate datacon names in datatype declaration: A',
      'duplicate type names in type declaration: t',
    ],
  ],
  [
    'datatype t = A and u = A and v = A',
    [
      'duplicate datacon names in datatype declaration: A',
      'duplicate datacon names in datatype declaration: A',
    ],
  ],
  ['datatype t = A | A', ['datatype t has duplicate constructor name(s): A']],
  ['datatype t = A | B | A | B | A', ['datatype t has duplicate constructor name(s): B,A']],
  [
    'datatype t = A | A and u = A',
    [
      'datatype t has duplicate constructor name(s): A',
      'duplicate datacon names in datatype declaration: A',
    ],
  ],
  ['abstype t = A and t = B with val x = 1 end', ['duplicate type names in type declaration: t']],
  [
    'abstype t = A and u = A with val x = 1 end',
    ['duplicate datacon names in datatype declaration: A'],
  ],
  [
    'val x = let datatype t = A and u = A in 1 end',
    ['duplicate datacon names in datatype declaration: A'],
  ],
  ['type t = int and t = bool', ['duplicate type definition: t']],
  ['exception E and E', ['duplicate exception declaration: E']],
  ['exception E = Fail and E = Fail', ['duplicate exception declaration: E']],
  [
    'exception E and F and E and F',
    ['duplicate exception declaration: E', 'duplicate exception declaration: F'],
  ],
  [
    'val x = 1 and x = 2 and y = 3 and y = 4',
    ['duplicate variable in pattern(s): x', 'duplicate variable in pattern(s): y'],
  ],
  ['val (x, x) = (1, 1) and y = 2', ['duplicate variable in pattern(s): x']],
  ['val x as x = 1', ['duplicate variable in pattern(s): x']],
  [
    'fun f x = 1 and f y = 2 and g x = 3 and g y = 4',
    ['duplicate function names in fun dec: f', 'duplicate function names in fun dec: g'],
  ],
  ['val rec f = fn x => x and f = fn y => y', ['duplicate function name in val rec dec: f']],
  [
    'fun f (x, x) (y, y) = 1',
    ['duplicate variable in pattern(s): x', 'duplicate variable in pattern(s): y'],
  ],
  ["datatype ('a, 'a) t = A of 'a", ['duplicate type variable name: a']],
  ["datatype (''a, ''a) t = A", ['duplicate type variable name: a']],
  [
    "datatype ('a, 'a, 'a) t = A",
    ['duplicate type variable name: a', 'duplicate type variable name: a'],
  ],
  ["type ('a, 'a) t = 'a", ['duplicate type variable name: a']],
  ["fun ('a, 'a) f (x : 'a) = x", ['duplicate type variable name: a']],
  ["val ('a, 'a) x = 1", ['duplicate type variable name: a']],
  // Constructor names SML reserves (CORE-03).
  ['datatype t = ref of int', ['datatype "t" has forbidden constructor name: "ref"']],
  [
    'datatype t = true | false',
    [
      'datatype "t" has forbidden constructor name: "false"',
      'datatype "t" has forbidden constructor name: "true"',
    ],
  ],
  ['datatype t = nil', ['datatype "t" has forbidden constructor name: "nil"']],
  ['datatype t = it', ['datatype "t" has forbidden constructor name: "it"']],
  ['datatype t = :: of int', ['datatype "t" has forbidden constructor name: "::"']],
  ['datatype t = A and u = ref', ['datatype "u" has forbidden constructor name: "ref"']],
  ['abstype t = ref with val x = 1 end', ['datatype "t" has forbidden constructor name: "ref"']],
  ['exception true', ['exception name "true" is forbidden']],
  ['exception false', ['exception name "false" is forbidden']],
  ['exception nil', ['exception name "nil" is forbidden']],
  ['exception ref', ['exception name "ref" is forbidden']],
  ['exception it of int', ['exception name "it" is forbidden']],
  ['exception ::', ['exception name "::" is forbidden']],
  // exception E = F needs an exception F.
  ['exception E = true', ['found data constructor instead of exception']],
  ['exception E = SOME', ['found data constructor instead of exception']],
  ['exception E = hd', ['found variable instead of exception']],
  [
    'exception E = Foo',
    ['found variable instead of exception', 'unbound variable or constructor: Foo'],
  ],
];

describe.runIf(pipelineAvailable())('declarations SML/NJ rejects', () => {
  for (const [src, expected] of REJECTIONS)
    it(src, () => {
      expect(headlines(src)).toEqual([...expected].sort());
      expect(check(`${src}\n`).diagnostics.every((d) => d.severity === 'error')).toBe(true);
    });
});

describe.runIf(pipelineAvailable())('names SML/NJ allows', () => {
  const ALLOWED: readonly [string, Record<string, string>][] = [
    ['datatype t = NONE', {}],
    ['exception SOME', {}],
    ['datatype it = A', {}],
    ['val it = 3', { it: 'int' }],
    ['fun it x = x', { it: "'a -> 'a" }],
    ['val rec it = fn x => x', { it: "'a -> 'a" }],
    ['fun true x = x', { true: "'a -> 'a" }],
    ['val f = fn x => fn x => x', { f: "'a -> 'b -> 'b" }],
    ["val ('a, 'b) x = 1", { x: 'int' }],
  ];
  for (const [src, types] of ALLOWED)
    it(src, () => {
      expect(report(src)).toEqual([]);
      expect(typesOf(check(`${src}\n`))).toEqual(types);
    });
});

describe.runIf(pipelineAvailable())('literals out of range (64-bit SML/NJ)', () => {
  const CASES: readonly [string, readonly string[]][] = [
    ['val a = 4611686018427387903', []],
    ['val a = ~4611686018427387904', []],
    ['val a = 4611686018427387904', ["literal '4611686018427387904' is too large for type int"]],
    ['val a = ~4611686018427387905', ["literal '~4611686018427387905' is too large for type int"]],
    [
      'val a = 999999999999999999999999999',
      ["literal '999999999999999999999999999' is too large for type int"],
    ],
    ['val a = 0x4000000000000000', ["literal '0x4000000000000000' is too large for type int"]],
    ['val a = ~0x4000000000000000', []],
    ['val a = 0wx7FFFFFFFFFFFFFFF', []],
    ['val a = 0w9223372036854775807', []],
    [
      'val a = 0w18446744073709551615',
      ["literal '0w18446744073709551615' is too large for type word"],
    ],
    [
      'val x = 0wxFFFFFFFFFFFFFFFFFFFFFFFFFFFF',
      ["literal '0wxFFFFFFFFFFFFFFFFFFFFFFFFFFFF' is too large for type word"],
    ],
    [
      'fun f 4611686018427387904 = true | f _ = false',
      ["literal '4611686018427387904' is too large for type int"],
    ],
    [
      'val a = (4611686018427387904, 1 + true)',
      [
        "literal '4611686018427387904' is too large for type int",
        'operator and operand do not agree [overload - bad instantiation]',
      ],
    ],
    ['val a = 1E308', []],
    ['val a = 1.7976931348623157999E308', []],
    ['val a = 1E9999', ["real literal '1E9999' is too large"]],
    ['val a = 1.7976931348623159E308', ["real literal '1.7976931348623159E308' is too large"]],
    ['val a = ~1E309', ["real literal '~1E309' is too large"]],
    [
      'val a = 1E309 + 1E309',
      ["real literal '1E309' is too large", "real literal '1E309' is too large"],
    ],
    ['val a = 1E~310', []],
    ['val a = 0E9999', []],
    ['val a = 0.0E~9999', []],
  ];
  for (const [src, expected] of CASES)
    it(src, () => {
      expect(headlines(src)).toEqual([...expected].sort());
      const errors = check(`${src}\n`).diagnostics.filter((d) => d.severity === 'error');
      expect(errors.length).toBe(expected.length);
    });

  it('warns, and binds 0.0, for a real literal too small to represent', () => {
    for (const lit of ['1E~9999', '2E~324', '4.94E~324']) {
      const r = check(`val a = ${lit}\n`);
      expect(r.diagnostics.map((d) => [d.severity, d.smlnjMessage])).toEqual([
        ['warning', `real literal '${lit}' is too small and will be rounded to 0.0`],
      ]);
      expect(typesOf(r)).toEqual({ a: 'real' });
    }
  });
});

describe.runIf(pipelineAvailable())('string escapes above 255', () => {
  const BS = String.fromCharCode(92);
  for (const esc of [`${BS}u0100`, `${BS}uFFFF`, `${BS}256`])
    it(`rejects "${esc}"`, () => {
      expect(headlines(`val x = "${esc}"`)).toEqual([
        `illegal string escape '${esc}' is too large`,
      ]);
    });
  for (const esc of [`${BS}u00FF`, `${BS}255`, `${BS}u00e9`])
    it(`accepts "${esc}"`, () => {
      expect(report(`val x = "${esc}"`)).toEqual([]);
      expect(report(`val c = #"${esc}"`)).toEqual([]);
    });
});

describe.runIf(pipelineAvailable())('a failed declaration in the rest of its phrase', () => {
  // SML/NJ compiles the declarations up to a `;` together. A name whose
  // declaration failed keeps the type it got (the error type where it
  // failed), so later uses in the phrase are silent; after the `;` it is
  // unbound. Recorded by piping each line to the REPL.
  const CASES: readonly [string, readonly string[]][] = [
    [
      'val x = 1+true val y = x^"a"',
      ['operator and operand do not agree [overload - bad instantiation]'],
    ],
    [
      'val x = 1+true; val y = x^"a"',
      [
        'operator and operand do not agree [overload - bad instantiation]',
        'unbound variable or constructor: x',
      ],
    ],
    [
      'val x = 1+true val y = x^"a" val z = 3 val w = z ^ "a"',
      [
        'operator and operand do not agree [overload - bad instantiation]',
        'operator and operand do not agree [tycon mismatch]',
      ],
    ],
    // The failed function keeps the type it got, bool -> bool.
    [
      'fun f x = x + true val y = f 1 ^ "a"',
      [
        'operator and operand do not agree [overload - bad instantiation]',
        'overloaded variable not defined at type',
      ],
    ],
    [
      'val x = 3 val x = 1+true val y = x^"a"',
      ['operator and operand do not agree [overload - bad instantiation]'],
    ],
    // A `;` inside a comment does not end the phrase.
    [
      'val x = 1 + true (* ; *) val y = x ^ "a"',
      ['operator and operand do not agree [overload - bad instantiation]'],
    ],
    [
      'val x = 1+true val y = x; val z = y',
      [
        'operator and operand do not agree [overload - bad instantiation]',
        'unbound variable or constructor: y',
      ],
    ],
  ];
  for (const [src, expected] of CASES)
    it(src, () => expect(headlines(src)).toEqual([...expected].sort()));

  it('binds no value whose type comes from the failed declaration', () => {
    const r = check('val x = 1+true val y = x val n = (x; 5) val k = 2\n');
    expect(typesOf(r)).toEqual({ n: 'int', k: 'int' });
    const later = check('val x = 1+true val y = x;\nval z = y\n').diagnostics;
    expect(later.map((d) => d.message)).toContain(
      'y is not defined, because its declaration on line 1 uses a declaration with an error',
    );
  });
});

describe.runIf(pipelineAvailable())('vectors #[...]', () => {
  const TYPES: readonly [string, string][] = [
    ['val x = #[1, 2]', 'int vector'],
    ['val x = #[]', "'a vector"],
    ['val x = [#[1], #[]]', 'int vector list'],
    ['val x = #[(1, 2)]', '(int * int) vector'],
    ['val x = (#[], #[])', "'a vector * 'b vector"],
    ['val x = #[fn x => x]', "('a -> 'a) vector"],
    ['val x : int vector = #[]', 'int vector'],
    ['val x = vector [1]', 'int vector'],
    ['val x = Vector.fromList [1, 2]', 'int vector'],
    ['fun x #[a, b] = a + b | x _ = 0', 'int vector -> int'],
    ['fun x #[] = 0 | x _ = 1', "'a vector -> int"],
    ['val x = case #[1] of #[y] => y | _ => 0', 'int'],
    ['val x = ref #[]', '?.X1 vector ref'],
  ];
  for (const [src, type] of TYPES)
    it(src, () => {
      const r = check(`${src}\n`);
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(typesOf(r)).toEqual({ x: type });
    });

  it('admit equality when their elements do', () => {
    expect(report('val r = #[1.0]\nval b = r = r').filter((e) => e.startsWith('error'))).toEqual([
      'error NOT_EQUALITY_TYPE: operator and operand do not agree [equality type required]',
    ]);
  });

  it('reject elements of different types, once for the whole vector', () => {
    for (const src of ['val x = #[1, "a"]', 'val x = #[1, 2.0, 3]', 'fun f #[1, "a"] = 0'])
      expect(check(`${src}\n`).diagnostics.filter((d) => d.severity === 'error')).toHaveLength(1);
  });
});

describe.runIf(pipelineAvailable())('Basis entries and integer types besides int', () => {
  // name -> type, as SML/NJ 110.99.3 prints them.
  const TYPES: readonly [string, string][] = [
    ['val x : Word8.word = 0w1', 'Word8.word'],
    ['val x : IntInf.int = 5', 'IntInf.int'],
    ['val x : IntInf.int = 99999999999999999999999999999999', 'IntInf.int'],
    ['val x : Word32.word = 0wxFFFFFFFF', 'Word32.word'],
    ['val x : Word64.word = 0w18446744073709551615', 'Word64.word'],
    ['val x : Int32.int = ~2147483648', 'Int32.int'],
    ['val x : Int64.int = 4611686018427387904', 'Int64.int'],
    ['val x : LargeInt.int = 5', 'IntInf.int'],
    ['val x : Position.int = 5', 'Int64.int'],
    ['val x : LargeWord.word = 0w5', 'Word64.word'],
    // An overloaded operator or literal takes what the abbreviation stands for.
    ['val x = IntInf.fromInt 3 + 4', '?.intinf'],
    ['val x = Word8.fromInt 3 + 0w4', '?.word8'],
    ['val x = Int.toLarge 5 + 1', '?.intinf'],
    ['val x = Int32.fromInt 3 + 4', '?.int32'],
    ['val x = [1, 2, IntInf.fromInt 3]', '?.intinf list'],
    ['val x = abs (IntInf.fromInt 3)', '?.intinf'],
    ['val x = IntInf.fromInt 3 div 2', '?.intinf'],
    ['val x = IntInf.fromInt 3 < 2', 'bool'],
    [
      'fun x (a, b) = (a + 1, IntInf.toString b, a = b)',
      '?.intinf * IntInf.int -> ?.intinf * string * bool',
    ],
    ['fun x (a : IntInf.int) = a + 9999999999999999999999', 'IntInf.int -> ?.intinf'],
    // Without such types in reach, literals stay plain ints and words.
    ['val x = 0w1 + 0w2', 'word'],
    ['fun x n = n + 1', 'int -> int'],
    // Basis values.
    ['val x = Int.toLarge', 'int -> IntInf.int'],
    ['val x = Int.fromLarge', 'IntInf.int -> int'],
    ['val x = LargeInt.fromInt', 'int -> IntInf.int'],
    ['val x = IntInf.toString', 'IntInf.int -> string'],
    ['val x = IntInf.pow', 'IntInf.int * int -> IntInf.int'],
    ['val x = Word8.toInt', 'Word8.word -> int'],
    ['val x = Word8.<<', 'Word8.word * word -> Word8.word'],
    ['val x = Word8.andb', 'Word8.word * Word8.word -> Word8.word'],
    ['val x = Word8.toLarge', 'Word8.word -> Word64.word'],
    ['val x = Word.toLargeInt', 'word -> IntInf.int'],
    ['val x = Word.toLarge', 'word -> Word64.word'],
    ['val x = LargeWord.fromInt', 'int -> Word64.word'],
    ['val x = Int64.fromInt', 'int -> Int64.int'],
    ['val x = Real.toLargeInt', 'IEEEReal.rounding_mode -> real -> IntInf.int'],
    ['val x = Real.fromLargeInt', 'IntInf.int -> real'],
    ['val x = Real.toInt', 'IEEEReal.rounding_mode -> real -> int'],
    ['val x = IEEEReal.TO_NEAREST', 'IEEEReal.rounding_mode'],
    ['val x = ListMergeSort.sort', "('a * 'a -> bool) -> 'a list -> 'a list"],
    ['val x = ListMergeSort.uniqueSort', "('a * 'a -> order) -> 'a list -> 'a list"],
    ['val x = use', 'string -> unit'],
    ['val x = Span', 'exn'],
    ['val x = vector', "'a list -> 'a vector"],
    ['fun x (r : Random.rand) = r = r', 'Random.rand -> bool'],
  ];
  for (const [src, type] of TYPES)
    it(src, () => {
      const r = check(`${src}\n`);
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(typesOf(r)).toEqual({ x: type });
    });

  const ERRORS: readonly [string, readonly string[]][] = [
    ['val x : Word8.word = 0w256', ["literal '0w256' is too large for type ?.word8"]],
    ['val x = Word8.fromInt 3 + 0w256', ["literal '0w256' is too large for type ?.word8"]],
    ['val x : Int32.int = 2147483648', ["literal '2147483648' is too large for type ?.int32"]],
    [
      'val x : Int64.int = 9223372036854775808',
      ["literal '9223372036854775808' is too large for type ?.int64"],
    ],
    [
      'val x : Word64.word = 0w18446744073709551616',
      ["literal '0w18446744073709551616' is too large for type ?.word64"],
    ],
    [
      'val x = Word8.fromInt 3 + 1',
      ['operator and operand do not agree [overload - bad instantiation]'],
    ],
    ['val x = abs (Word8.fromInt 1)', ['overloaded variable not defined at type']],
    [
      'val w : word = 1 val y = IntInf.fromInt 2',
      ['pattern and expression in val dec do not agree [overload - bad instantiation]'],
    ],
  ];
  for (const [src, expected] of ERRORS)
    it(`rejects ${src}`, () => expect(headlines(src)).toEqual([...expected].sort()));
});

describe.runIf(pipelineAvailable())('labels repeated in a record type', () => {
  it('are rejected as in record expressions and patterns', () => {
    expect(headlines('type t = {a : int, a : bool, a : int}')).toEqual([
      'duplicate label in record: a',
      'duplicate label in record: a',
    ]);
    expect(headlines('fun f (x : {a : int, a : int}) = 1')).toEqual([
      'duplicate label in record: a',
    ]);
  });
});
