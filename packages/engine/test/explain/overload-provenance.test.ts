/** Exact messages captured from SML/NJ 110.99.3, including successful controls. */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

const cases: [string, string[]][] = [
  [
    'fun f x : int option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  int option option\n  result type:  int option\n  in declaration: f = (fn x => SOME (f x): int option)',
    ],
  ],
  [
    'val x = 0w0\nsignature S = sig end\nval _ = x: Word8.word',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: Word8.word\n  in expression: x: Word8.word',
    ],
  ],
  [
    'val bad = 1 : string',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[INT]\n  constraint: string\n  in expression: 1: string",
    ],
  ],
  [
    'fun f a : string = 1',
    [
      "right-hand-side of clause does not agree with function result type [overload - bad instantiation]\n  expression:  'Z[INT]\n  result type:  string\n  in declaration: f = (fn a => 1: string)",
    ],
  ],
  [
    'val bad = size 1',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: string\n  operand:         'Z[INT]\n  in expression: size 1",
    ],
  ],
  [
    'val bad = [1, ""]',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[INT] * 'Z[INT] list\n  operand:         'Z[INT] * string list\n  in expression: 1 :: \"\" :: nil",
    ],
  ],
  [
    'val bad = if true then 1 else ""',
    [
      'types of if branches do not agree [overload - bad instantiation]\n  then branch: \'Z[INT]\n  else branch: string\n  in expression: if true then 1 else ""',
    ],
  ],
  [
    'val bad = case true of true => 1 | false => ""',
    [
      'types of rules do not agree [overload - bad instantiation]\n  earlier rule(s): bool -> \'Z[INT]\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = 1 handle _ => ""',
    [
      'expression and handler do not agree [overload - bad instantiation]\n  body:          \'Z[INT]\n  handler range:          string\n  in expression: 1\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  ['val bad = 1 : IntInf.int', []],
  [
    'val bad = (1 : int) : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: string\n  in expression: 1: int: string',
    ],
  ],
  [
    'fun f a : string = (1 : int)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  int\n  result type:  string\n  in declaration: f = (fn a => 1: int: string)',
    ],
  ],
  [
    'val bad = size (1 : int)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         int\n  in expression: size (1: int)',
    ],
  ],
  [
    'val bad = [(1 : int), ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int * int list\n  operand:         int * string list\n  in expression: (1: int) :: "" :: nil',
    ],
  ],
  [
    'val bad = if true then (1 : int) else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: int\n  else branch: string\n  in expression: if true then 1: int else ""',
    ],
  ],
  [
    'val bad = case true of true => (1 : int) | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> int\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = (1 : int) handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          int\n  handler range:          string\n  in expression: 1: int\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val bad = (1 : int) : IntInf.int',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: IntInf.int\n  in expression: 1: int: IntInf.int',
    ],
  ],
  [
    'val x = 1;\nval bad = x : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val x = 1;\nfun f a : string = x',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  int\n  result type:  string\n  in declaration: f = (fn a => x: string)',
    ],
  ],
  [
    'val x = 1;\nval bad = size x',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         int\n  in expression: size x',
    ],
  ],
  [
    'val x = 1;\nval bad = [x, ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int * int list\n  operand:         int * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'val x = 1;\nval bad = if true then x else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: int\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'val x = 1;\nval bad = case true of true => x | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> int\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val x = 1;\nval bad = x handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          int\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val x = 1;\nval bad = x : IntInf.int',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: IntInf.int\n  in expression: x: IntInf.int',
    ],
  ],
  [
    'fun f x = (x : int; x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'fun f x = (x + 1; x : string)',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[INT]\n  constraint: string\n  in expression: x: string",
    ],
  ],
  [
    'fun f x = (x + (1 : int); x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = let val x = 1 in x : string end',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[INT]\n  constraint: string\n  in expression: x: string",
    ],
  ],
  [
    'val bad = let val x : int = 1 in x : string end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: int\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = 0w1 : string',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[WORD]\n  constraint: string\n  in expression: 0w1: string",
    ],
  ],
  [
    'fun f a : string = 0w1',
    [
      "right-hand-side of clause does not agree with function result type [overload - bad instantiation]\n  expression:  'Z[WORD]\n  result type:  string\n  in declaration: f = (fn a => 0w1: string)",
    ],
  ],
  [
    'val bad = size 0w1',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: string\n  operand:         'Z[WORD]\n  in expression: size 0w1",
    ],
  ],
  [
    'val bad = [0w1, ""]',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[WORD] * 'Z[WORD] list\n  operand:         'Z[WORD] * string list\n  in expression: 0w1 :: \"\" :: nil",
    ],
  ],
  [
    'val bad = if true then 0w1 else ""',
    [
      'types of if branches do not agree [overload - bad instantiation]\n  then branch: \'Z[WORD]\n  else branch: string\n  in expression: if true then 0w1 else ""',
    ],
  ],
  [
    'val bad = case true of true => 0w1 | false => ""',
    [
      'types of rules do not agree [overload - bad instantiation]\n  earlier rule(s): bool -> \'Z[WORD]\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = 0w1 handle _ => ""',
    [
      'expression and handler do not agree [overload - bad instantiation]\n  body:          \'Z[WORD]\n  handler range:          string\n  in expression: 0w1\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  ['val bad = 0w1 : Word8.word', []],
  [
    'val bad = (0w1 : word) : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: string\n  in expression: 0w1: word: string',
    ],
  ],
  [
    'fun f a : string = (0w1 : word)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  word\n  result type:  string\n  in declaration: f = (fn a => 0w1: word: string)',
    ],
  ],
  [
    'val bad = size (0w1 : word)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         word\n  in expression: size (0w1: word)',
    ],
  ],
  [
    'val bad = [(0w1 : word), ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: word * word list\n  operand:         word * string list\n  in expression: (0w1: word) :: "" :: nil',
    ],
  ],
  [
    'val bad = if true then (0w1 : word) else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: word\n  else branch: string\n  in expression: if true then 0w1: word else ""',
    ],
  ],
  [
    'val bad = case true of true => (0w1 : word) | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> word\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = (0w1 : word) handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          word\n  handler range:          string\n  in expression: 0w1: word\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val bad = (0w1 : word) : Word8.word',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: Word8.word\n  in expression: 0w1: word: Word8.word',
    ],
  ],
  [
    'val x = 0w1;\nval bad = x : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val x = 0w1;\nfun f a : string = x',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  word\n  result type:  string\n  in declaration: f = (fn a => x: string)',
    ],
  ],
  [
    'val x = 0w1;\nval bad = size x',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         word\n  in expression: size x',
    ],
  ],
  [
    'val x = 0w1;\nval bad = [x, ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: word * word list\n  operand:         word * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'val x = 0w1;\nval bad = if true then x else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: word\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'val x = 0w1;\nval bad = case true of true => x | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> word\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val x = 0w1;\nval bad = x handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          word\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val x = 0w1;\nval bad = x : Word8.word',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: Word8.word\n  in expression: x: Word8.word',
    ],
  ],
  [
    'fun f x : word option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  word option option\n  result type:  word option\n  in declaration: f = (fn x => SOME (f x): word option)',
    ],
  ],
  [
    'fun f x = (x : word; x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'fun f x = (x + 0w1; x : string)',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[WORD]\n  constraint: string\n  in expression: x: string",
    ],
  ],
  [
    'fun f x = (x + (0w1 : word); x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = let val x = 0w1 in x : string end',
    [
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[WORD]\n  constraint: string\n  in expression: x: string",
    ],
  ],
  [
    'val bad = let val x : word = 0w1 in x : string end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = 1.0 : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: 1.0: string',
    ],
  ],
  [
    'fun f a : string = 1.0',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real\n  result type:  string\n  in declaration: f = (fn a => 1.0: string)',
    ],
  ],
  [
    'val bad = size 1.0',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         real\n  in expression: size 1.0',
    ],
  ],
  [
    'val bad = [1.0, ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: real * real list\n  operand:         real * string list\n  in expression: 1.0 :: "" :: nil',
    ],
  ],
  [
    'val bad = if true then 1.0 else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: real\n  else branch: string\n  in expression: if true then 1.0 else ""',
    ],
  ],
  [
    'val bad = case true of true => 1.0 | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> real\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = 1.0 handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          real\n  handler range:          string\n  in expression: 1.0\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val bad = 1.0 : int',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: int\n  in expression: 1.0: int',
    ],
  ],
  [
    'val bad = (1.0 : real) : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: 1.0: real: string',
    ],
  ],
  [
    'fun f a : string = (1.0 : real)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real\n  result type:  string\n  in declaration: f = (fn a => 1.0: real: string)',
    ],
  ],
  [
    'val bad = size (1.0 : real)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         real\n  in expression: size (1.0: real)',
    ],
  ],
  [
    'val bad = [(1.0 : real), ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: real * real list\n  operand:         real * string list\n  in expression: (1.0: real) :: "" :: nil',
    ],
  ],
  [
    'val bad = if true then (1.0 : real) else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: real\n  else branch: string\n  in expression: if true then 1.0: real else ""',
    ],
  ],
  [
    'val bad = case true of true => (1.0 : real) | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> real\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val bad = (1.0 : real) handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          real\n  handler range:          string\n  in expression: 1.0: real\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val bad = (1.0 : real) : int',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: int\n  in expression: 1.0: real: int',
    ],
  ],
  [
    'val x = 1.0;\nval bad = x : string',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val x = 1.0;\nfun f a : string = x',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real\n  result type:  string\n  in declaration: f = (fn a => x: string)',
    ],
  ],
  [
    'val x = 1.0;\nval bad = size x',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         real\n  in expression: size x',
    ],
  ],
  [
    'val x = 1.0;\nval bad = [x, ""]',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: real * real list\n  operand:         real * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'val x = 1.0;\nval bad = if true then x else ""',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: real\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'val x = 1.0;\nval bad = case true of true => x | false => ""',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> real\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'val x = 1.0;\nval bad = x handle _ => ""',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          real\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'val x = 1.0;\nval bad = x : int',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: int\n  in expression: x: int',
    ],
  ],
  [
    'fun f x : real option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real option option\n  result type:  real option\n  in declaration: f = (fn x => SOME (f x): real option)',
    ],
  ],
  [
    'fun f x = (x : real; x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'fun f x = (x + 1.0; x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'fun f x = (x + (1.0 : real); x : string)',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = let val x = 1.0 in x : string end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'val bad = let val x : real = 1.0 in x : string end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: real\n  constraint: string\n  in expression: x: string',
    ],
  ],
  [
    'fun f (): int = 13 | f (): bool = true',
    [
      'parameter or result constraints of clauses do not agree [tycon mismatch]\n  this clause:      unit -> bool\n  previous clauses:      unit -> int\n  in declaration: f = (fn () => 13: int  | () => true: bool)',
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  bool\n  result type:  int\n  in declaration: f = (fn () => 13: int  | () => true: bool)',
    ],
  ],
  [
    'val _ = let val x = ref [] in (!x = [1], !x = [true]) end',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[INT] list * 'Z[INT] list\n  operand:         'Z[INT] list * bool list\n  in expression: ! x = true :: nil",
    ],
  ],
  [
    'fun f x = (x : int; [x, ""])',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: int * int list\n  operand:         int * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'fun f x : int option = [f x]',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  int option list\n  result type:  int option\n  in declaration: f = (fn x => f x :: nil: int option)',
    ],
  ],
  [
    'fun f x = (x : int; if true then x else "")',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: int\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'fun f x = (x : int; case true of true => x | false => "")',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> int\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'fun f x = (x : int; size x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         int\n  in expression: size x',
    ],
  ],
  [
    'fun f x = (x : int; x handle _ => "")',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          int\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'fun f x : word option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  word option option\n  result type:  word option\n  in declaration: f = (fn x => SOME (f x): word option)',
    ],
  ],
  [
    'fun f x : word option = [f x]',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  word option list\n  result type:  word option\n  in declaration: f = (fn x => f x :: nil: word option)',
    ],
  ],
  [
    'fun f x = (x : word; [x, ""])',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: word * word list\n  operand:         word * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'fun f x = (x : word; if true then x else "")',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: word\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'fun f x = (x : word; case true of true => x | false => "")',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> word\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'fun f x = (x : word; x handle _ => "")',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          word\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'fun f x = (x : word; size x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         word\n  in expression: size x',
    ],
  ],
  [
    'fun f x : real option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real option option\n  result type:  real option\n  in declaration: f = (fn x => SOME (f x): real option)',
    ],
  ],
  [
    'fun f x : real option = [f x]',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  real option list\n  result type:  real option\n  in declaration: f = (fn x => f x :: nil: real option)',
    ],
  ],
  [
    'fun f x = (x : real; [x, ""])',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: real * real list\n  operand:         real * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'fun f x = (x : real; if true then x else "")',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: real\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'fun f x = (x : real; case true of true => x | false => "")',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> real\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'fun f x = (x : real; x handle _ => "")',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          real\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'fun f x = (x : real; size x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         real\n  in expression: size x',
    ],
  ],
  [
    'fun f x : IntInf.int option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  IntInf.int option option\n  result type:  IntInf.int option\n  in declaration: f = (fn x => SOME (f x): IntInf.int option)',
    ],
  ],
  [
    'fun f x : IntInf.int option = [f x]',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  IntInf.int option list\n  result type:  IntInf.int option\n  in declaration: f = (fn x => f x :: nil: IntInf.int option)',
    ],
  ],
  [
    'fun f x = (x : IntInf.int; [x, ""])',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: IntInf.int * IntInf.int list\n  operand:         IntInf.int * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'fun f x = (x : IntInf.int; case true of true => x | false => "")',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> IntInf.int\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'fun f x = (x : IntInf.int; if true then x else "")',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: IntInf.int\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'fun f x = (x : IntInf.int; size x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         IntInf.int\n  in expression: size x',
    ],
  ],
  [
    'fun f x = (x : IntInf.int; x handle _ => "")',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          IntInf.int\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'fun f x : Word8.word option = SOME (f x)',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  Word8.word option option\n  result type:  Word8.word option\n  in declaration: f = (fn x => SOME (f x): Word8.word option)',
    ],
  ],
  [
    'fun f x : Word8.word option = [f x]',
    [
      'right-hand-side of clause does not agree with function result type [tycon mismatch]\n  expression:  Word8.word option list\n  result type:  Word8.word option\n  in declaration: f = (fn x => f x :: nil: Word8.word option)',
    ],
  ],
  [
    'fun f x = (x : Word8.word; [x, ""])',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: Word8.word * Word8.word list\n  operand:         Word8.word * string list\n  in expression: x :: "" :: nil',
    ],
  ],
  [
    'fun f x = (x : Word8.word; if true then x else "")',
    [
      'types of if branches do not agree [tycon mismatch]\n  then branch: Word8.word\n  else branch: string\n  in expression: if true then x else ""',
    ],
  ],
  [
    'fun f x = (x : Word8.word; case true of true => x | false => "")',
    [
      'types of rules do not agree [tycon mismatch]\n  earlier rule(s): bool -> Word8.word\n  this rule: bool -> string\n  in rule: false => ""',
    ],
  ],
  [
    'fun f x = (x : Word8.word; x handle _ => "")',
    [
      'expression and handler do not agree [tycon mismatch]\n  body:          Word8.word\n  handler range:          string\n  in expression: x\n  handle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           _ => ""| exn => raise exn',
    ],
  ],
  [
    'fun f x = (x : Word8.word; size x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string\n  operand:         Word8.word\n  in expression: size x',
    ],
  ],
  [
    'functor F () = struct val x = 0w0 structure S = struct end val _ = x: Word8.word end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: Word8.word\n  in expression: x: Word8.word',
    ],
  ],
  [
    'structure S = struct val x = 0w0 structure S = struct end val _ = x: Word8.word end',
    [
      'expression does not match constraint [tycon mismatch]\n  expression: word\n  constraint: Word8.word\n  in expression: x: Word8.word',
    ],
  ],
  // An earlier declaration's annotation fixes its own name's type, not a literal of
  // this declaration that clashes with that name (nightly random programs).
  [
    'val v1 = true : bool\nval v2 = if true then v1 else 2',
    [
      "types of if branches do not agree [overload - bad instantiation]\n  then branch: bool\n  else branch: 'Z[INT]\n  in expression: if true then v1 else 2",
    ],
  ],
  [
    'val v1 = "" : string\nfun f2 (x8 : \'c) (x9 : bool) = case true of NONE => 7 | (SOME z21) => v1',
    [
      "types of rules do not agree [overload - bad instantiation]\n  earlier rule(s): 'Z option -> 'Y[INT]\n  this rule: 'Z option -> string\n  in rule: SOME z21 => v1",
      `case object and rules do not agree [tycon mismatch]\n  rule domain: 'Z option\n  object: bool\n  in expression: (case true${' '.repeat(1000)}of NONE => 7   | SOME z21 => v1)`,
    ],
  ],
  // A written result type fixes a recursive call's type in a function of one
  // argument; a curried function's is checked after its body.
  [
    'fun f x : int = 3.0 * (7 * f x)',
    [
      'operator and operand do not agree [tycon mismatch]\n  operator domain: real * real\n  operand:         real * int\n  in expression: 3.0 * (7 * f x)',
    ],
  ],
  [
    'fun f x y : int = 3.0 * (7 * f x y)',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: real * real\n  operand:         real * 'Z[INT]\n  in expression: 3.0 * (7 * (f x) y)",
    ],
  ],
  [
    'fun f2 (x17 : bool -> string) (x18 : int list) : int = (3.0 + 3.0) * ((7 * 5) * (f2 x17 x18))',
    [
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: real * real\n  operand:         real * 'Z[INT]\n  in expression: (3.0 + 3.0) * (7 * 5 * (f2 x17) x18)",
    ],
  ],
  [
    'val v0 = 2.5 : real\nfun f5 ((x34, x35) : string list * int) = case v0 of 3 => 0 | z36 => 0',
    [
      `case object and rules do not agree [overload - bad instantiation]\n  rule domain: 'Z[INT]\n  object: real\n  in expression: (case v0${' '.repeat(1000)}of 3 => 0   | z36 => 0)`,
    ],
  ],
];

describe('overloading at the point of the clash', () => {
  it.each(cases)('%s', (source, expected) => {
    expect(
      check(source)
        .diagnostics.filter((d) => d.severity === 'error')
        .map((d) => d.smlnjMessage),
    ).toEqual(expected);
  });
});
