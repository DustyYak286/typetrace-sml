/**
 * C4: the per-declaration checks (redundant and nonexhaustive matches, val
 * bindings, the value restriction, polyEqual).
 *
 * 1. Against SML/NJ 110.99.3: every message of these kinds in the public
 *    corpus snapshots, at the same position with the same text, and no
 *    others. (tests/blame/warnings-smlnj.test.ts runs more programs through
 *    a live SML/NJ.)
 * 2. What students read: examples of missing values, the explanation of an
 *    unreachable clause, and fixes that really remove the error.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '../../src/contracts/diagnostics.js';
import { tuple, tvar, type Type } from '../../src/contracts/types.js';
import { check } from '../../src/check/index.js';
import { needsPolyEqual } from '../../src/explain/warnings.js';
import { intType, listOf, optionOf, refOf } from '../../src/types/builtins.js';
import { asOracle, warningsOf } from './declarations.js';

const REPO = join(import.meta.dirname, '../../../..');
const KINDS =
  /^(match |binding not|redundant patterns|calling polyEqual|type vars not generalized)/;

function smlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? smlFiles(p) : p.endsWith('.sml') ? [p] : [];
    });
}

interface Snapshot {
  readonly smlnjVersion: string;
  readonly messages: readonly {
    readonly severity: string;
    readonly line: number;
    readonly column: number;
    readonly endLine: number;
    readonly endColumn: number;
    readonly text: string;
  }[];
}

describe('agrees with SML/NJ 110.99.3 on the public corpus', () => {
  const files = smlFiles(join(REPO, 'tests/corpus/public')).filter((f) =>
    existsSync(f.replace(/\.sml$/, '.smlnj.json')),
  );
  it('has corpus files with these messages', () => {
    expect(files.length).toBeGreaterThan(100);
  });
  for (const file of files) {
    const snap = JSON.parse(
      readFileSync(file.replace(/\.sml$/, '.smlnj.json'), 'utf8'),
    ) as Snapshot;
    it.runIf(snap.smlnjVersion === '110.99.3')(relative(REPO, file), () => {
      const source = readFileSync(file, 'utf8');
      const want = snap.messages
        .filter((m) => KINDS.test(m.text))
        .map((m) => `${m.severity} ${m.line}.${m.column}-${m.endLine}.${m.endColumn} ${m.text}`)
        .sort();
      const got = warningsOf(source)
        .map((d) => asOracle(source, d))
        .filter((s) => KINDS.test(s.replace(/^\S+ \S+ /, '')))
        .sort();
      expect(got).toEqual(want);
    });
  }
});

const only = (source: string, code: Diagnostic['code']) =>
  warningsOf(source).filter((d) => d.code === code);

function applyFix(source: string, d: Diagnostic, k: number): string {
  let out = source;
  for (const e of [...d.fixes[k]!.edits].sort((a, b) => b.span.start - a.span.start))
    out = out.slice(0, e.span.start) + e.newText + out.slice(e.span.end);
  return out;
}

describe('nonexhaustive matches name a missing value', () => {
  const cases: [string, string][] = [
    ['fun head (x :: _) = x', 'No clause of head matches head []'],
    ['fun fromSome (SOME x) = x', 'No clause of fromSome matches fromSome NONE'],
    ['fun firstTwo [a, b] = (a, b)', 'No clause of firstTwo matches firstTwo []'],
    ['fun describe 0 = "zero" | describe 1 = "one"', 'No clause of describe matches describe 2'],
    ['fun color "red" = 1 | color "" = 2', 'No clause of color matches color "a"'],
    ['fun ch #"a" = 1', 'No clause of ch matches ch #"b"'],
    [
      'datatype dir = N | E | S | W\nfun turn N = E | turn E = S | turn S = W',
      'No clause of turn matches turn W',
    ],
    [
      'fun both (true, true) = 1 | both (false, _) = 0',
      'No clause of both matches both (true, false)',
    ],
    ['fun f 0 y = 1 | f x 0 = 2', 'No clause of f matches f 1 1'],
    ['fun g (SOME (x, [])) = 1 | g NONE = 0', 'No clause of g matches g (SOME (_, _ :: _))'],
    ['val k = case [1] of [] => 0 | [x] => x', 'This case has no branch for _ :: _ :: _'],
    ['val h = fn SOME x => x', 'This fn has no branch for NONE'],
    ['fun lst [x, y] = x + y | lst (x :: y :: z :: _) = z', 'No clause of lst matches lst []'],
    ['fun r {a = 1, b} = b | r {a, b = 2} = a', 'No clause of r matches r {a = 0, b = 0}'],
  ];
  for (const [source, message] of cases)
    it(source, () => {
      const [d, ...rest] = only(source, 'NONEXHAUSTIVE_MATCH');
      expect(rest).toEqual([]);
      expect(d!.message).toBe(message);
      expect(d!.severity).toBe('warning');
      expect(d!.detail).toContain('raises Match');
    });

  it('stays quiet when every value is covered', () => {
    const complete = [
      'fun len [] = 0 | len (_ :: xs) = 1 + len xs',
      'fun un () = 1',
      'fun deref (ref x) = x',
      'fun pair (a, b) = a + b',
      'fun ord LESS = 1 | ord EQUAL = 2 | ord GREATER = 3',
      'fun opt NONE = 0 | opt (SOME 0) = 1 | opt (SOME _) = 2',
      'datatype t = A | B of int\nfun f A = 0 | f (B 1) = 1 | f (B n) = n',
      'fun all (x as (_ :: _)) = x | all [] = []',
      'val x = (raise Fail "a") handle Fail "y" => 1',
      'fun zip ([], _) = [] | zip (_, []) = [] | zip (x :: xs, y :: ys) = (x, y) :: zip (xs, ys)',
    ];
    for (const source of complete) expect(warningsOf(source), source).toEqual([]);
  });
});

describe('redundant matches', () => {
  it('fail the declaration and explain which earlier clause hides the unreachable one', () => {
    const source = 'fun describe n =\n  case n of\n    _ => "anything"\n  | 0 => "zero"';
    const [d] = only(source, 'REDUNDANT_MATCH');
    expect(d!.severity).toBe('error');
    expect(d!.message).toBe('The case branch for 0 can never be reached');
    expect(d!.detail).toContain(
      'Case branch 1 (_) matches every value, so case branch 2 (0) is never used.',
    );
    expect(d!.suspects.map((s) => source.slice(s.span.start, s.span.end))).toEqual([
      '0 => "zero"',
      '_ => "anything"',
    ]);
    expect(d!.fixes[0]).toMatchObject({
      title: 'Move the case branch for 0 above the case branch for _',
      confidence: 'likely',
      verified: true,
    });
    expect(applyFix(source, d!, 0)).toBe(
      'fun describe n =\n  case n of\n    0 => "zero"\n  | _ => "anything"',
    );
  });

  it('spot a misspelled constructor that became a variable', () => {
    const source =
      'fun describe opt =\n  case opt of\n    none => "nothing"\n  | SOME x => "something"';
    const [d] = only(source, 'REDUNDANT_MATCH');
    expect(d!.detail).toContain('You likely meant the constructor NONE.');
    expect(source.slice(d!.suspects[0]!.span.start, d!.suspects[0]!.span.end)).toBe('none');
    expect(d!.fixes[0]!.title).toBe('Use the constructor NONE instead of the variable none');
    expect(d!.fixes[0]!.confidence).toBe('likely');
  });

  it('do not call a name a misspelled constructor when the constructor would not fit', () => {
    for (const source of ['fun f none = 0 | f 1 = 1', 'fun f tru = 0 | f "a" = 1']) {
      const [d] = only(source, 'REDUNDANT_MATCH');
      expect(d!.detail, source).not.toContain('You likely meant');
      expect(d!.fixes.map((f) => f.title).join(' '), source).not.toContain('Use the constructor');
    }
  });

  it('suggest deleting a catch-all left in the middle when moving does not work', () => {
    const source = 'fun len [] = 0\n  | len xs = 1\n  | len (_ :: xs) = 1 + len xs';
    const [d] = only(source, 'REDUNDANT_MATCH');
    expect(d!.message).toBe('The clause len (_ :: xs) can never be reached');
    expect(d!.fixes.map((f) => f.title)).toEqual([
      'Delete the clause for len xs',
      'Delete the unreachable clause for len (_ :: xs)',
    ]);
    expect(applyFix(source, d!, 0)).toBe('fun len [] = 0\n  | len (_ :: xs) = 1 + len xs');
  });

  it('report redundant and nonexhaustive together, as SML/NJ does', () => {
    const [d] = only('fun g (x :: xs) = 1\n  | g [x] = 2', 'REDUNDANT_MATCH');
    expect(d!.smlnjMessage).toBe(
      'match redundant and nonexhaustive\n          x :: xs => ...\n    -->   x :: nil => ...\n  ',
    );
    expect(d!.detail).toContain('for example g []');
  });

  it('compare constants by value', () => {
    expect(only('fun hx 0x10 = 1 | hx 16 = 2 | hx _ = 3', 'REDUNDANT_MATCH')).toHaveLength(1);
    expect(only('fun s "a\\n" = 1 | s "a\\010" = 2 | s _ = 3', 'REDUNDANT_MATCH')).toHaveLength(1);
    expect(only('fun s "a" = 1 | s "b" = 2 | s _ = 3', 'REDUNDANT_MATCH')).toEqual([]);
  });

  it('cover handlers too', () => {
    const [d] = only('fun g x = (x div 0) handle Div => 1 | Div => 2', 'REDUNDANT_MATCH');
    expect(d!.smlnjMessage).toBe(
      'redundant patterns in match\n          Div => ...\n    -->   Div => ...\n  ',
    );
  });

  it('offer only fixes that type check and leave no unreachable clause', () => {
    const programs = [
      'fun describe n =\n  case n of\n    _ => "anything"\n  | 0 => "zero"',
      'fun describe opt =\n  case opt of\n    none => "nothing"\n  | SOME x => "something"',
      'fun len [] = 0\n  | len xs = 1\n  | len (_ :: xs) = 1 + len xs',
      'fun f (x, y) = 1\n  | f (x, y) = 2',
      'fun first (x :: _) = x\n  | first (x :: y :: _) = y\n  | first [] = 0',
      'datatype t = Leaf | Node of t * t\nfun size leaf = 1\n  | size (Node (l, r)) = size l + size r',
      // A name close to a constructor that does not fit the type: not a typo fix.
      'fun f none = 0 | f 1 = 1',
      'fun f tru = 0 | f "a" = 1',
    ];
    let fixes = 0;
    for (const source of programs) {
      const ds = only(source, 'REDUNDANT_MATCH');
      expect(ds, source).toHaveLength(1);
      ds[0]!.fixes.forEach((f, k) => {
        expect(f.verified).toBe(true);
        const fixed = applyFix(source, ds[0]!, k);
        const r = check(fixed, { trace: false, explain: false });
        expect(
          r.diagnostics.filter((x) => x.severity === 'error'),
          `${f.title}\n${fixed}`,
        ).toEqual([]);
        expect(only(fixed, 'REDUNDANT_MATCH'), fixed).toEqual([]);
        fixes++;
      });
    }
    expect(fixes).toBeGreaterThanOrEqual(10);
  });

  it('copy the code they move exactly as written (ERR-10)', () => {
    const source = 'fun f _ = "x" | f 0 = "a  b"';
    const d = only(source, 'REDUNDANT_MATCH')[0]!;
    expect(d.fixes[0]!.title).toBe('Move the clause for f 0 above the clause for f _');
    expect(applyFix(source, d, 0)).toBe('fun f 0 = "a  b"\n  | f _ = "x"');
    // A clause over several lines keeps its line breaks and its string.
    const multi = 'fun f _ = "x"\n  | f 0 =\n      "a  b"';
    expect(applyFix(multi, only(multi, 'REDUNDANT_MATCH')[0]!, 0)).toBe(
      'fun f 0 =\n      "a  b"\n  | f _ = "x"',
    );
  });
});

describe('names follow scope', () => {
  it('tells apart exceptions of the same name from different structures', () => {
    const exns = 'structure A = struct exception E end\nstructure B = struct exception E end\n';
    expect(warningsOf(`${exns}fun f A.E = 1 | f B.E = 2 | f _ = 3`)).toEqual([]);
    const [d] = only(`${exns}fun f A.E = 1 | f A.E = 2 | f _ = 3`, 'REDUNDANT_MATCH');
    expect(d!.message).toBe('The clause f A.E can never be reached');
  });

  it('forget a datatype after the let that declares it', () => {
    // Outside the let, A is a variable, so it matches everything.
    const [d] = only(
      'fun f x = (let datatype t = A | B in () end; case x of A => 1 | _ => 2)',
      'REDUNDANT_MATCH',
    );
    expect(d!.message).toBe('The case branch for _ can never be reached');
  });

  it('see the constructors an open brings in', () => {
    const [d] = only(
      'structure S = struct datatype t = A | B end\nfun f x = let open S in case x of A => 1 end',
      'NONEXHAUSTIVE_MATCH',
    );
    expect(d!.message).toBe('This case has no branch for B');
  });

  it('name a missing constructor of the datatype that is matched', () => {
    const [d] = only(
      'datatype t = A | B\nval f = (let datatype u = A | C in () end; fn A => 1)',
      'NONEXHAUSTIVE_MATCH',
    );
    expect(d!.message).toBe('This fn has no branch for B');
  });

  it('warn about polyEqual only for the Basis = and <>', () => {
    expect(
      only('fun op <> (x, y) = true\nfun f x y = x <> y\nval g = op <>', 'POLY_EQUAL'),
    ).toEqual([]);
    expect(only('fun f x y = let fun op <> (a, b) = false in x <> y end', 'POLY_EQUAL')).toEqual(
      [],
    );
    expect(only('fun f x y = x <> y', 'POLY_EQUAL')).toHaveLength(1);
  });
});

describe('val bindings', () => {
  it('warn when the pattern can fail, with an example', () => {
    const [d] = only('val x :: rest = [1, 2, 3]', 'NONEXHAUSTIVE_BINDING');
    expect(d!.message).toBe('val x :: rest = ... fails if the value is []');
    expect(d!.smlnjMessage).toBe('binding not exhaustive\n          x :: rest = ...');
    expect(
      only(
        'val (a, b) = (1, 2)\nval {x, y} = {x = 1, y = 2}\nval () = ()',
        'NONEXHAUSTIVE_BINDING',
      ),
    ).toEqual([]);
  });
});

describe('the value restriction', () => {
  it('warns for top-level values that are not syntactic values', () => {
    const source = 'val r = ref []\nval idList = map (fn x => x)\nval (b1, b2) = (ref [], 1)';
    const ds = only(source, 'VALUE_RESTRICTION');
    expect(ds.map((d) => d.message)).toEqual([
      "r cannot be polymorphic, so its type 'a list ref is fixed to ?.X1 list ref",
      "idList cannot be polymorphic, so its type 'a list -> 'a list is fixed to ?.X1 list -> ?.X1 list",
      "b1 cannot be polymorphic, so its type 'a list ref is fixed to ?.X1 list ref",
    ]);
    expect(ds[0]!.detail).toContain('val r : int list ref = ref []');
    expect(ds[1]!.detail).toContain('fun idList y = map (fn x => x) y');
  });

  it('stays quiet for values, hidden bindings, wildcards and later uses', () => {
    const source = [
      'val id = fn x => x',
      'val empties = []',
      'val noneVal = SOME []',
      'val pair = (fn x => x, [] : int list)',
      'val _ = ref []',
      'local val hidden = ref [] in val visible = 1 end',
      'val inner = let val r = ref [] in 1 end',
      'val r = ref []',
      'val s = !r',
    ].join('\n');
    expect(only(source, 'VALUE_RESTRICTION').map((d) => d.message)).toEqual([
      "r cannot be polymorphic, so its type 'a list ref is fixed to ?.X1 list ref",
    ]);
  });
});

describe('the value restriction, as SML/NJ reports it', () => {
  it('warns once for each name with type variables of its own (ERR-06)', () => {
    expect(
      only('val (r, s) = (ref [], ref [])', 'VALUE_RESTRICTION').map((d) => d.message),
    ).toEqual([
      "r cannot be polymorphic, so its type 'a list ref is fixed to ?.X1 list ref",
      "s cannot be polymorphic, so its type 'a list ref is fixed to ?.X1 list ref",
    ]);
    expect(only('val {a = r, b = s} = {a = ref [], b = ref []}', 'VALUE_RESTRICTION')).toHaveLength(
      2,
    );
    expect(
      only('structure S = struct val (r, s) = (ref [], ref []) end', 'VALUE_RESTRICTION'),
    ).toHaveLength(2);
    // Two names for one ref: one type variable, one warning.
    expect(only('val (r, s) = let val z = ref [] in (z, z) end', 'VALUE_RESTRICTION')).toHaveLength(
      1,
    );
  });

  it('warns after an error in what raise raises, as raise still has its own type (ERR-07)', () => {
    for (const src of [
      'val x = raise 1',
      'val x = raise true',
      'exception E of int\nval x = raise E',
    ]) {
      const ds = check(src).diagnostics;
      expect(
        ds.map((d) => d.code),
        src,
      ).toContain('VALUE_RESTRICTION');
      expect(
        ds.filter((d) => d.severity === 'error'),
        src,
      ).toHaveLength(1);
    }
  });

  it('names the part of the value each name is bound to', () => {
    const ds = only('val (a, b) = (ref NONE, ref (fn x => x))', 'VALUE_RESTRICTION');
    expect(ds.map((d) => d.detail.match(/\. ([ab]) is bound to ([^,]*),/)?.slice(1))).toEqual([
      ['a', 'ref NONE'],
      ['b', 'ref (fn x => x)'],
    ]);
  });

  it('warns after an error when the pattern can fail, as SML/NJ (ERR-07)', () => {
    for (const src of ['val [a] = 1', 'val (a :: _) = 1', 'val SOME y = 1'])
      expect(
        check(src).diagnostics.map((d) => d.code),
        src,
      ).toContain('VALUE_RESTRICTION');
    // A pattern that cannot fail is generalized; an error in the expression gives the
    // names its error type: no warning, as in SML/NJ.
    for (const src of ['val (p, q) = 1', 'val [a] = [true] + 1'])
      expect(
        check(src).diagnostics.map((d) => d.code),
        src,
      ).not.toContain('VALUE_RESTRICTION');
  });

  it('says exactly what a placeholder type rules out (ERR-17)', () => {
    const [d] = only('val r = ref []\nval n = length (!r)', 'VALUE_RESTRICTION');
    expect(d!.detail).not.toMatch(/cannot be used with any real type/);
    expect(d!.detail).toContain(
      '?.X1 is a placeholder type that no value has. So a use of r that needs ?.X1 to be int, string or any other type is a type error, but a use that works whatever type ?.X1 is (such as length (!r)) still type checks.',
    );
  });
});

describe('polyEqual', () => {
  it('follows SML/NJ on which types need the general equality test', () => {
    const a = tvar(1, true);
    const table: [Type, boolean][] = [
      [a, true],
      [listOf(a), true],
      [intType, false],
      [listOf(intType), false],
      [refOf(a), false],
      [listOf(refOf(a)), true],
      [optionOf(a), true],
      [optionOf(refOf(a)), false],
      [optionOf(optionOf(a)), true],
      [tuple([refOf(a), intType]), false],
      [tuple([a, a]), true],
      [listOf(refOf(intType)), false],
    ];
    for (const [t, want] of table) expect(needsPolyEqual(t), JSON.stringify(t)).toBe(want);
  });

  it('knows the Basis types SML/NJ compares with polyEqual (Random.rand, Time.time)', () => {
    const basis = (path: string, name: string): Type => ({
      tag: 'con',
      con: { name, stamp: 9000, arity: 0, path: [path], equality: 'always' },
      args: [],
    });
    expect(needsPolyEqual(basis('Random', 'rand'))).toBe(true);
    expect(needsPolyEqual(basis('Time', 'time'))).toBe(true);
    expect(needsPolyEqual(basis('Word8Vector', 'vector'))).toBe(true);
    // Measured: no warning for IntInf.int, Word8.word, Int64.int, Date.month.
    expect(needsPolyEqual(basis('IntInf', 'int'))).toBe(false);
    expect(needsPolyEqual(basis('Word8', 'word'))).toBe(false);
  });

  it('points at = itself, and suggests pattern matching for comparisons with []', () => {
    const source = 'fun isEmpty l = l = []';
    const [d] = only(source, 'POLY_EQUAL');
    expect(d!.span).toEqual({ start: 18, end: 18 });
    expect(d!.message).toBe(
      "This = compares values of type ''a list, so SML/NJ uses its general equality test",
    );
    expect(d!.detail).toContain('null l');
    expect(only('fun eqi (x : int, y) = x = y', 'POLY_EQUAL')).toEqual([]);
  });

  it('promises that an annotation removes the warning only when it does (ERR-04)', () => {
    // SML/NJ compares arrays with polyEqual whatever their element type.
    const [arr] = only('fun f x = (Array.length x, x = x)', 'POLY_EQUAL');
    expect(arr!.detail).not.toMatch(/annotation that fixes/);
    expect(arr!.detail).toContain('whatever their element type');
    expect(only('fun f (x : int array) = (Array.length x, x = x)', 'POLY_EQUAL')).toHaveLength(1);
    const [one] = only('datatype t = A of int\nfun f (x : t) = x = x', 'POLY_EQUAL');
    expect(one!.detail).toContain('a datatype with a single constructor');
    expect(only("datatype 'a t = A | B\nfun f (x : ''a t) = x = x", 'POLY_EQUAL')).toEqual([]);
    const [v] = only('fun f x = x = x', 'POLY_EQUAL');
    expect(v!.detail).toContain('for example int instead of');
    expect(only('fun f (x : int) = x = x', 'POLY_EQUAL')).toEqual([]);
  });

  it('warns at each use of a name bound to = (ERR-05)', () => {
    const ds = only('val eq = op =\nfun f x = eq (x, x)', 'POLY_EQUAL');
    expect(ds.map((d) => d.message)).toEqual([
      "This = compares values of type ''a, so SML/NJ uses its general equality test",
      "This use of eq compares values of type ''a, so SML/NJ uses its general equality test",
    ]);
    expect(ds[1]!.detail).toMatch(/^eq is = under another name/);
    expect(only('val eq = op =\nfun f (x : int) = eq (x, x)', 'POLY_EQUAL')).toHaveLength(1);
    expect(
      only('structure S = struct val eq = op <> end\nfun f x = S.eq (x, x)', 'POLY_EQUAL'),
    ).toHaveLength(2);
    // A pattern that binds more than the name is not an alias SML/NJ inlines.
    expect(only('val (eq, n) = (op =, 1)\nfun f x = eq (x, x)', 'POLY_EQUAL')).toHaveLength(1);
  });
});
