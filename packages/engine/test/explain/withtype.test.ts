/** Exact error text captured live from SML/NJ 110.99.3. */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

const cases: { name: string; source: string; expected: string[] }[] = [
  {
    name: 'bool chain',
    source: 'type u = int; datatype t = T of u * v withtype u = bool and v = u; val x = T(true, 6)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: v * v\n  operand:         bool * 'Z[INT]\n  in expression: T (true,6)",
    ],
  },
  {
    name: 'int chain',
    source: 'type u = real; datatype t = T of u * v withtype u = int and v = u; val x = T(1, 1.0)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: v * v\n  operand:         int * real\n  in expression: T (1,1.0)',
    ],
  },
  {
    name: 'independent aliases',
    source: 'datatype t = T of u * v withtype u = int and v = int; val x = T(1, true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: v * v\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'three chain',
    source:
      'datatype t = T of u * v * w withtype u = int and v = u and w = v; val x = T(1, 2, true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: w * w * w\n  operand:         int * int * bool\n  in expression: T (1,2,true)',
    ],
  },
  {
    name: 'reverse reference',
    source: 'type v = int; datatype t = T of u * v withtype u = v and v = bool; val x = T(1, 2)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * v\n  operand:         int * 'Z[INT]\n  in expression: T (1,2)",
    ],
  },
  {
    name: 'group datatype',
    source: 'datatype t = T of u * bool and s = S withtype u = s; val x = T(S, 1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * bool\n  operand:         s * 'Z[INT]\n  in expression: T (S,1)",
    ],
  },
  {
    name: 'parameter chain',
    source:
      "datatype 'a t = T of 'a u * 'a v withtype 'a u = 'a list and 'a v = 'a u; val x = T([1], true)",
    expected: [
      "operator and operand do not agree [tycon mismatch]\n  operator domain: 'Z[INT] v * 'Z[INT] v\n  operand:         'Z[INT] list * bool\n  in expression: T (1 :: nil,true)",
    ],
  },
  {
    name: 'parameter reorder',
    source:
      "datatype ('a,'b) t = T of ('a,'b) u * ('b,'a) v withtype ('a,'b) u = 'a * 'b and ('a,'b) v = ('b,'a) u; val x = T((1,true), (2,3))",
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: ('Z[INT],bool) u * (bool,'Z[INT]) v\n  operand:         ('Z[INT] * bool) * ('Z[INT] * 'Y[INT])\n  in expression: T ((1,true),(2,3))",
    ],
  },
  {
    name: 'pattern chain',
    source: 'datatype t = T of u * v withtype u = int and v = u; fun f (T(1,true)) = ()',
    expected: [
      'constructor and argument do not agree in pattern [tycon mismatch]\n  constructor: v * v -> t\n  argument:    int * bool\n  in pattern: T (1,true)',
    ],
  },
  {
    name: 'val pattern',
    source: 'datatype t = T of u * v withtype u = int and v = u; val T(1,true) = T(1,2)',
    expected: [
      'constructor and argument do not agree in pattern [tycon mismatch]\n  constructor: v * v -> t\n  argument:    int * bool\n  in pattern: T (1,true)',
    ],
  },
  {
    name: 'annot expression',
    source: 'datatype t = T withtype u = int and v = u; val x = ((1,true): u * v)',
    expected: [
      'expression does not match constraint [tycon mismatch]\n  expression: int * bool\n  constraint: u * v\n  in expression: (1,true): u * v',
    ],
  },
  {
    name: 'annot pattern',
    source: 'datatype t = T withtype u = int and v = u; val (1,true): u * v = (1,2)',
    expected: [
      'pattern and constraint do not agree [tycon mismatch]\n  pattern:    int * bool\n  constraint:    u * v\n  in pattern: (1,true) : u * v',
    ],
  },
  {
    name: 'function alias',
    source: 'datatype t = T of u * bool withtype u = int -> int; val x = T(fn x => x, 1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * bool\n  operand:         (int -> int) * 'Z[INT]\n  in expression: T ((fn x => x),1)",
    ],
  },
  {
    name: 'alias tuple',
    source: 'datatype t = T of u withtype u = int * bool; val x = T(1, 2)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u\n  operand:         int * 'Z[INT]\n  in expression: T (1,2)",
    ],
  },
  {
    name: 'control',
    source: 'datatype t = T of u * v withtype u = int and v = u; val x = T(1, 2)',
    expected: [],
  },
  {
    name: 'ordinary equal',
    source: 'type u = int; type v = int; datatype t = T of u * v; val x = T(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: u * v\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'unused alias',
    source: 'datatype t = T of u * bool withtype u = int and v = int; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: v * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'after alias',
    source: 'datatype t = T of u * bool withtype u = int; type v = u; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'no alias on domain',
    source: 'datatype t = T of int * bool withtype u = int; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'tuple equivalent',
    source:
      'datatype t = T of u * v withtype u = int * bool and v = int * bool; val x = T((1,true), (1,1))',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: v * v\n  operand:         (int * bool) * (int * 'Z[INT])\n  in expression: T ((1,true),(1,1))",
    ],
  },
  {
    name: 'list equivalent',
    source:
      "datatype 'a t = T of 'a u * 'a v withtype 'a u = 'a list and 'b v = 'b list; val x = T([1],true)",
    expected: [
      "operator and operand do not agree [tycon mismatch]\n  operator domain: 'Z[INT] v * 'Z[INT] v\n  operand:         'Z[INT] list * bool\n  in expression: T (1 :: nil,true)",
    ],
  },
  {
    name: 'constant parameter',
    source:
      "datatype 'a t = T of 'a u * 'a v withtype 'a u = int and 'b v = int; val x = T(1,true)",
    expected: [
      "operator and operand do not agree [tycon mismatch]\n  operator domain: 'Z v * 'Z v\n  operand:         int * bool\n  in expression: T (1,true)",
    ],
  },
  {
    name: 'different arity',
    source: "datatype 'a t = T of u * 'a v withtype u = int and 'a v = int; val x = T(1,true)",
    expected: [
      "operator and operand do not agree [tycon mismatch]\n  operator domain: u * 'Z v\n  operand:         int * bool\n  in expression: T (1,true)",
    ],
  },
  {
    name: 'local',
    source: 'val x = let datatype t = T of u * v withtype u = int and v = u in T(1,true) end',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int * int\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'structure',
    source:
      'structure S = struct datatype t = T of u * v withtype u = int and v = u end; val x = S.T(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: S.v * S.v\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'shadow',
    source: 'datatype t = T of u * v withtype u = int and v = u; type v = bool; val x = T(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: u * u\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'late datatype',
    source:
      'datatype t = T of u * v withtype u = int and v = u; datatype s = S of u * v withtype u = bool and v = u; val x = T(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int * int\n  operand:         int * bool\n  in expression: T (1,true)',
    ],
  },
  {
    name: 'function returning datatype',
    source:
      'datatype t = T of u * v withtype u = int and v = u; fun f (x:u, y:v) = T(x,y); val x = f(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: u * v\n  operand:         int * bool\n  in expression: f (1,true)',
    ],
  },
  {
    name: 'constructor value',
    source: 'datatype t = T of u * v withtype u = int and v = u; val f = T; val x = f(1,true)',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: v * v\n  operand:         int * bool\n  in expression: f (1,true)',
    ],
  },
  {
    name: 'qualified ordinary constructor',
    source: 'structure S = struct datatype t = T of int end; val x = S.T true',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int\n  operand:         bool\n  in expression: T true',
    ],
  },
  {
    name: 'qualified exception',
    source: 'structure S = struct exception E of int end; val x = S.E true',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int\n  operand:         bool\n  in expression: E true',
    ],
  },
  {
    name: 'qualified function',
    source: 'structure S = struct fun f (x:int) = x end; val x = S.f true',
    expected: [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int\n  operand:         bool\n  in expression: S.f true',
    ],
  },
  {
    name: 'group pattern',
    source: 'datatype t = T of u * bool and s = S withtype u = s; fun f (T(S,1)) = ()',
    expected: [
      "constructor and argument do not agree in pattern [overload - bad instantiation]\n  constructor: u * bool -> t\n  argument:    s * 'Z[INT]\n  in pattern: T (S,1)",
    ],
  },
  {
    name: 'parameter pattern',
    source:
      "datatype 'a t = T of 'a u * 'a v withtype 'a u = 'a list and 'a v = 'a u; fun f (T([1],true)) = ()",
    expected: [
      "constructor and argument do not agree in pattern [tycon mismatch]\n  constructor: 'a v * 'a v -> 'a t\n  argument:    'Z[INT] list * bool\n  in pattern: T (1 :: nil,true)",
    ],
  },
  {
    name: 'pattern annotation first literal',
    source: 'datatype t = T withtype u = bool and v = u; val (1,true): u * v = (true,true)',
    expected: [
      "pattern and constraint do not agree [overload - bad instantiation]\n  pattern:    'Z[INT] * bool\n  constraint:    u * v\n  in pattern: (1,true) : u * v",
    ],
  },
  {
    name: 'outer alias',
    source: 'type u = int; datatype t = T of u * bool withtype v = string; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: u * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'outer equivalent alias',
    source: 'type u = int; datatype t = T of u * bool withtype v = int; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: v * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'alias in list',
    source: 'datatype t = T of u list * bool withtype u = int and v = u; val x = T([1],1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: v list * bool\n  operand:         int list * 'Z[INT]\n  in expression: T (1 :: nil,1)",
    ],
  },
  {
    name: 'whole domain alias',
    source: 'datatype t = T of int * bool withtype u = int * bool; val x = T(1,1)',
    expected: [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: int * bool\n  operand:         int * 'Z[INT]\n  in expression: T (1,1)",
    ],
  },
  {
    name: 'qualified pattern',
    source:
      'structure S = struct datatype t = T of u * v withtype u = int and v = u end; fun f (S.T(1,true)) = ()',
    expected: [
      'constructor and argument do not agree in pattern [tycon mismatch]\n  constructor: S.v * S.v -> S.t\n  argument:    int * bool\n  in pattern: T (1,true)',
    ],
  },
];

describe('withtype error messages', () => {
  for (const { name, source, expected } of cases) {
    it.each([true, false])(`${name} (trace: %s)`, (trace) => {
      expect(
        check(source, { trace })
          .diagnostics.filter((d) => d.severity === 'error')
          .map((d) => d.smlnjMessage),
      ).toEqual(expected);
    });
  }
});
