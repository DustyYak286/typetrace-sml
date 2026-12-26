/**
 * "What SML/NJ would say" against SML/NJ 110.99.3 itself: the oracle
 * snapshots of the public corpus (tests/corpus/public/**\/*.smlnj.json) and of
 * the generated programs (tests/corpus/generated). The website shows this
 * text under "What SML/NJ says", so it must be SML/NJ's.
 * Each type error is paired with the SML/NJ error on the same line (or within
 * two lines), then its headline and its whole text are compared.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';

interface OracleMessage {
  readonly severity: string;
  readonly line: number;
  readonly headline: string;
  readonly text: string;
}

const corpus = join(__dirname, '../../../../tests/corpus');

function compare(dir: string): {
  paired: number;
  headlines: number;
  texts: number;
  misses: string[];
} {
  let paired = 0;
  let headlines = 0;
  let texts = 0;
  const misses: string[] = [];
  const files = (d: string): string[] =>
    readdirSync(d)
      .sort()
      .flatMap((x) =>
        statSync(join(d, x)).isDirectory()
          ? files(join(d, x)).map((y) => join(x, y))
          : x.endsWith('.sml')
            ? [x]
            : [],
      );
  for (const f of files(dir)) {
    const snap = join(dir, f.replace(/\.sml$/, '.smlnj.json'));
    if (!existsSync(snap)) continue;
    const oracle = JSON.parse(readFileSync(snap, 'utf8')) as {
      smlnjVersion: string;
      messages: OracleMessage[];
    };
    if (!oracle.smlnjVersion.startsWith('110.99')) continue;
    const errors = oracle.messages.filter((m) => m.severity === 'error');
    const src = readFileSync(join(dir, f), 'utf8');
    const lineOf = (off: number) => src.slice(0, off).split('\n').length;
    const used = new Set<number>();
    for (const d of check(src).diagnostics) {
      if (d.phase !== 'type' || d.severity !== 'error') continue;
      const line = lineOf(d.span.start);
      const ours = d.smlnjMessage ?? '';
      // Of several errors on one line, the one that reads the same.
      const near = (m: OracleMessage, i: number, lines: number) =>
        !used.has(i) && Math.abs(m.line - line) <= lines;
      let k = errors.findIndex((m, i) => near(m, i, 0) && m.text === ours);
      if (k < 0) k = errors.findIndex((m, i) => near(m, i, 0));
      if (k < 0) k = errors.findIndex((m, i) => near(m, i, 2));
      if (k < 0) continue;
      used.add(k);
      paired++;
      const want = errors[k]!;
      if (ours.split('\n')[0] === want.headline) headlines++;
      else misses.push(`${f}:${line}: ${ours.split('\n')[0]} | ${want.headline}`);
      if (ours === want.text) texts++;
    }
  }
  return { paired, headlines, texts, misses };
}

describe('the SML/NJ message', () => {
  it('reads like SML/NJ 110.99.3 for the public corpus', () => {
    const r = compare(join(corpus, 'public'));
    expect(r.paired).toBeGreaterThanOrEqual(155);
    // Every headline is SML/NJ's.
    expect(r.misses).toEqual([]);
    // A ratchet: raise this as the printing gets closer.
    expect(r.texts).toBeGreaterThanOrEqual(155);
  });

  it('reads like SML/NJ 110.99.3 for the generated programs', () => {
    const r = compare(join(corpus, 'generated'));
    expect(r.paired).toBeGreaterThanOrEqual(39);
    expect(r.headlines, r.misses.join('\n')).toBeGreaterThanOrEqual(37);
    expect(r.texts).toBeGreaterThanOrEqual(35);
  });

  it('reports an overloaded operator given a tuple where the two types meet', () => {
    const d = check('val total = foldl (fn x => fn y => x + y) 0 [1, 2]').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z * 'Y -> 'Y\n  operand:         'X[OL(+)] -> 'X[OL(+)] -> 'X[OL(+)]\n  in expression: foldl (fn x => (fn y => x + y))",
    );
    expect(check('fun twice (p : int * int) = p + p').diagnostics[0]!.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[OL(+)] * 'Z[OL(+)]\n  operand:         (int * int) * (int * int)\n  in expression: p + p",
    );
    // A type without arguments is checked at the end of the declaration.
    expect(check('fun twice (s : string) = s + s').diagnostics[0]!.smlnjMessage).toBe(
      'overloaded variable not defined at type\n  symbol: +\n  type: string',
    );
  });

  it('types the operands before the operator, and keeps a placeholder type', () => {
    const d = check('val r = ref []\nval x = 1 :: !r').diagnostics.find(
      (x) => x.severity === 'error',
    )!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[INT] * 'Z[INT] list\n  operand:         'Z[INT] * ?.X1 list\n  in expression: 1 :: ! r",
    );
  });

  it('shows an annotated integer literal as overloaded', () => {
    expect(check('val n = 7 : string').diagnostics[0]!.smlnjMessage).toBe(
      "expression does not match constraint [overload - bad instantiation]\n  expression: 'Z[INT]\n  constraint: string\n  in expression: 7: string",
    );
  });

  it('shows an integer literal as an overloaded type, as 110.99.3 does', () => {
    const d = check('fun shout x = x ^ "!"\nval n = shout 5').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: string\n  operand:         'Z[INT]\n  in expression: shout 5",
    );
  });

  it('names the operator an overloaded type belongs to', () => {
    const d = check('fun f (r : int ref) = r + 1').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[OL(+)] * 'Z[OL(+)]\n  operand:         int ref * 'Y[INT]\n  in expression: r + 1",
    );
  });

  it('shows the types after the failed unification, with what it bound', () => {
    const d = check('val l = [1, 2] @ 3').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[INT] list * 'Z[INT] list\n  operand:         'Z[INT] list * 'Y[INT]\n  in expression: (1 :: 2 :: nil) @ 3",
    );
  });

  it('types each rule on its own, then unifies it with the earlier rules', () => {
    const d = check('fun double opt = case opt of SOME n => SOME (n * 2) | NONE => 0')
      .diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "types of rules do not agree [overload - bad instantiation]\n  earlier rule(s): 'Z[INT] option -> 'Z[INT] option\n  this rule: 'Z[INT] option -> 'Y[INT]\n  in rule: NONE => 0",
    );
  });

  it('says an operator of unknown type is not a function when it would contain itself', () => {
    const d = check('fun g x = x x').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator is not a function [circularity]\n  operator: 'Z\n  in expression: x x",
    );
  });

  it('parenthesizes an operand only when it binds less tightly', () => {
    const d = check('val r = ref [true]\nval () = r := 1 :: nil').diagnostics[0]!;
    expect(d.smlnjMessage).toMatch(/in expression: r := 1 :: nil$/);
  });

  it('reports a list as SML/NJ types it, from the right', () => {
    const d = check('val xs = [1, 2, "three"]').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[INT] * 'Z[INT] list\n  operand:         'Z[INT] * string list\n  in expression: 2 :: \"three\" :: nil",
    );
  });

  it("lets an operator's type take any type, and fails on the literal", () => {
    const d = check('fun f (x : int) = (case [] of [] => "" | (z :: zs) => 0) + 0').diagnostics;
    expect(d.map((x) => x.smlnjMessage)).toContain(
      `operator and operand do not agree [overload - bad instantiation]\n  operator domain: string * string\n  operand:         string * 'Z[INT]\n  in expression: (case nil${' '.repeat(1000)}of nil => ""   | z :: zs => 0) + 0`,
    );
  });

  it('lays out a handler as SML/NJ does, with the literal still overloaded', () => {
    const d = check('val h = hd [1, 2] handle Empty => "empty"').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      `expression and handler do not agree [overload - bad instantiation]\n  body:          'Z[INT]\n  handler range:          string\n  in expression: hd (1 :: 2 :: nil)\n  handle${' '.repeat(1003)}Empty => "empty"| exn => raise exn`,
    );
  });

  it('types a case by its first rule and its object by the code', () => {
    const d = check('val v = case 0 of NONE => 0 | SOME z => "b"').diagnostics;
    expect(d.map((x) => x.smlnjMessage)).toEqual([
      `types of rules do not agree [overload - bad instantiation]\n  earlier rule(s): 'Z option -> 'Y[INT]\n  this rule: 'Z option -> string\n  in rule: SOME z => "b"`,
      `case object and rules do not agree [overload - bad instantiation]\n  rule domain: 'Z option\n  object: 'Y[INT]\n  in expression: (case 0${' '.repeat(1000)}of NONE => 0   | SOME z => "b")`,
    ]);
  });

  it('shows what a list element bound before its unification failed', () => {
    expect(check('val ps = [(1, 2), (3, "4")]').diagnostics[0]!.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: ('Z[INT] * 'Y[INT]) * ('Z[INT] * 'Y[INT]) list\n  operand:         ('Z[INT] * 'Y[INT]) * ('Z[INT] * string) list\n  in expression: (1,2) :: (3,\"4\") :: nil",
    );
  });

  it('keeps the literal in ref 0 overloaded, also through a name bound to it', () => {
    const d = check('fun count n = let val i = ref 0 in while !i < n do i := i + 1; !i end')
      .diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      "operator and operand do not agree [overload - bad instantiation]\n  operator domain: 'Z[OL(+)] * 'Z[OL(+)]\n  operand:         'Y[INT] ref * 'X[INT]\n  in expression: i + 1",
    );
  });

  it("gives a recursive call the type of the earlier clauses' results", () => {
    const at = (src: string) => check(src).diagnostics[0]!.smlnjMessage!.split('\n')[1];
    expect(at('fun f 0 = 1 | f n = n * f (n - 1) + "a"')).toBe(
      "  operator domain: 'Z[INT] * 'Z[INT]",
    );
    expect(at('fun h 0 = size "a" | h n = n * h (n - 1) + "a"')).toBe(
      '  operator domain: int * int',
    );
  });

  it('prints a name bound nowhere as SML/NJ does, <errorvar>', () => {
    const d = check('val x = 1 == 1').diagnostics.find((x) => x.phase === 'type')!;
    expect(d.smlnjMessage).toBe(
      "operator is not a function [overload - bad instantiation]\n  operator: 'Z[INT]\n  in expression: 1 <errorvar>",
    );
  });

  it("keeps a list argument's element type overloaded", () => {
    const d = check('val ys = map (fn x => x + 1) ["a", "b"]').diagnostics[0]!;
    expect(d.smlnjMessage).toBe(
      'operator and operand do not agree [overload - bad instantiation]\n  operator domain: \'Z[INT] list\n  operand:         string list\n  in expression: (map (fn x => x + 1)) ("a" :: "b" :: nil)',
    );
  });
});
