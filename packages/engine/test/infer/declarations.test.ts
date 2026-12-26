/**
 * Type, datatype and abstype declarations print as SML/NJ's REPL prints them
 * (recorded from SML/NJ 110.99.3), and bind what SML/NJ binds.
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/index.js';
import { errorCount, pipelineAvailable } from './helpers.js';

/** The REPL's lines: `datatype ...`, `type ...`, `val x : t`. */
function lines(src: string): string[] {
  return check(`${src}\n`).bindings.map((b) =>
    b.kind === 'val' ? `val ${b.name} : ${b.printed}` : b.printed,
  );
}

const CASES: readonly { src: string; out: readonly string[]; errors?: number }[] = [
  // Parameters print as 'a, 'b, ... in order, in the header and the body alike.
  { src: "type ('k,'v) dict = ('k * 'v) list", out: ["type ('a,'b) dict = ('a * 'b) list"] },
  {
    src: "datatype 'k tree = Leaf | Node of 'k tree * 'k * 'k tree",
    out: ["datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree"],
  },
  { src: "datatype ('b,'a) t = A of 'a * 'b", out: ["datatype ('a,'b) t = A of 'b * 'a"] },
  {
    src: "datatype ('x,'y) e = L of 'x | R of 'y",
    out: ["datatype ('a,'b) e = L of 'a | R of 'b"],
  },
  // A parameter spelled ''a is an ordinary parameter.
  {
    src: "datatype ''a t = T of ''a\nval x = T 1.0",
    out: ["datatype 'a t = T of 'a", 'val x : real t'],
  },
  {
    src: "type ''a t = ''a list\nval x : real t = [1.0]",
    out: ["type 'a t = 'a list", 'val x : real t'],
  },
  {
    src: "datatype ''a tree = Empty | Node of ''a tree * ''a * ''a tree\nfun size Empty = 0 | size (Node (l, _, r)) = size l + 1 + size r\nval n = size (Node (Empty, 1.5, Empty))",
    out: [
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree",
      "val size : 'a tree -> int",
      'val n : int',
    ],
  },
  // A type declaration prints its body as written, abbreviations included.
  { src: 'type t = int\ntype u = t', out: ['type t = int', 'type u = t'] },
  {
    src: "type 'a pair = 'a * 'a\ntype ip = int pair\ntype ps = ip list",
    out: ["type 'a pair = 'a * 'a", 'type ip = int pair', 'type ps = ip list'],
  },
  // A datatype prints its constructors' arguments with abbreviations
  // expanded; the constructors themselves keep them.
  {
    src: "datatype 'a t2 = A of 'a s withtype 'a s = 'a list\nval a = A",
    out: ["datatype 'a t2 = A of 'a list", "type 'a s = 'a list", "val a : 'a s -> 'a t2"],
  },
  {
    src: 'type tt = int * int\ndatatype d = D of tt\nval dd = D',
    out: ['type tt = int * int', 'datatype d = D of int * int', 'val dd : tt -> d'],
  },
  {
    src: 'type tt = int * int\ndatatype f = F of f2 withtype f2 = tt list',
    out: ['type tt = int * int', 'datatype f = F of (int * int) list', 'type f2 = tt list'],
  },
  // withtype bindings are read in order: a later one may use an earlier one.
  {
    src: 'datatype t = T withtype u = int and v = u\nval y : v = 1',
    out: ['datatype t = T', 'type u = int', 'type v = u', 'val y : v'],
  },
  { src: 'datatype t = T withtype v = u and u = int', out: [], errors: 1 },
  // A type declaration's bindings are simultaneous.
  { src: 'type u = int and v = u', out: [], errors: 1 },
  // An abstype is a datatype inside its body (equality included) and an
  // abstract type outside it, printed first.
  { src: 'abstype t = T with val x = T = T end', out: ['type t', 'val x : bool'] },
  { src: 'abstype t2 = T2 with val y = T2 end', out: ['type t2', 'val y : t2'] },
  {
    src: 'abstype t = T with val y = T end\nval z = y = y',
    out: ['type t', 'val y : t'],
    errors: 1,
  },
  { src: 'abstype t = T with end\nval w = T', out: ['type t'], errors: 1 },
  {
    src: "abstype 'a t = T of 'a * u withtype u = int with fun mk x = T (x, 0) fun eq (T (a, _), T (b, _)) = a = b end\nval v : u = 3\nval e = eq (mk 1, mk 2)",
    out: [
      "type 'a t",
      'type u = int',
      "val mk : 'a -> 'a t",
      "val eq : ''a t * ''a t -> bool",
      'val v : u',
      'val e : bool',
    ],
  },
  // Replication copies the original's constructors, whatever their names
  // mean by now, and prints them.
  {
    src: 'datatype t = A\ndatatype u = A\ndatatype v = datatype t\nval x = A',
    out: ['datatype t = A', 'datatype u = A', 'datatype v = A', 'val x : t'],
  },
  {
    src: "datatype 'a tr = L | N of 'a tr * 'a\ndatatype tr2 = datatype tr\nval n = N (L, 1)",
    out: [
      "datatype 'a tr = L | N of 'a tr * 'a",
      "datatype 'a tr2 = L | N of 'a tr * 'a",
      'val n : int tr',
    ],
  },
  { src: 'datatype l = datatype list', out: ["datatype 'a l = :: of 'a * 'a list | nil"] },
  {
    src: 'datatype w = datatype bool\nval q = true : w',
    out: ['datatype w = false | true', 'val q : bool'],
  },
  {
    src: 'type ab = int * int\ndatatype w = W of ab\ndatatype w2 = datatype w',
    out: ['type ab = int * int', 'datatype w = W of int * int', 'datatype w2 = W of int * int'],
  },
  { src: 'datatype u = datatype int', out: [], errors: 1 },
  { src: 'datatype u = datatype unit', out: [], errors: 1 },
  { src: 'datatype u = datatype nothing', out: [], errors: 1 },
  // What a declaration binds prints in the order it is declared.
  {
    src: 'local in val x = 1 datatype t = A val y = A end',
    out: ['val x : int', 'datatype t = A', 'val y : t'],
  },
];

describe.runIf(pipelineAvailable())('declarations print as in SML/NJ', () => {
  for (const c of CASES)
    it(c.src.replace(/\n/g, ' / '), () => {
      expect(lines(c.src)).toEqual(c.out);
      expect(errorCount(check(`${c.src}\n`))).toBe(c.errors ?? 0);
    });
});
