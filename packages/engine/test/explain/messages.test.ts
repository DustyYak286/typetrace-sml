/**
 * Headlines, explanations and fixes on the real checker's output, for the
 * situations students meet most. Each program is ours (not taken from anywhere).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';
import type { Diagnostic } from '../../src/contracts/diagnostics.js';

function typeErrors(source: string): Diagnostic[] {
  return check(source).diagnostics.filter((d) => d.phase === 'type' && d.severity === 'error');
}

function only(source: string): Diagnostic {
  const ds = typeErrors(source);
  expect(ds.map((d) => d.message)).toHaveLength(1);
  return ds[0]!;
}

describe('headlines name the code at the level of the rule, with whole types', () => {
  const cases: [string, string, string][] = [
    [
      'result annotation',
      'fun double (x : int) : string = x * 2',
      'double is declared to return a string, but its body x * 2 is an int',
    ],
    [
      'result annotation, through a let',
      'fun area (w, h) : int = let val a = w * h in Int.toString a end',
      'area is declared to return an int, but its body returns Int.toString a, which is a string',
    ],
    [
      'andalso operand',
      'fun f (a : bool, b : int) = a andalso b + 1',
      'The right operand of andalso must be a bool, but b + 1 is an int',
    ],
    [
      'while condition',
      'fun loop (i : int ref) = while !i do i := !i + 1',
      'The condition of a while loop must be a bool, but !i is an int',
    ],
    [
      'case arms',
      'fun f opt = case opt of NONE => "nothing" | SOME n => n + 1',
      'The arms of this case return different types: string and int',
    ],
    [
      'list argument: whole types, not element types',
      'val lens = map size [1, 2, 3]',
      'map size expects a string list, but [1, 2, 3] is an int list',
    ],
    [
      'one component of a tuple argument',
      'fun addFront (x, xs) = [x] :: xs\nval l = addFront (0, [1, 2])',
      'addFront expects an int list list as the second component of its argument, but [1, 2] is an int list',
    ],
    [
      'too many arguments to a tupled function',
      'fun add (x, y) = x + y\nval six = add (1, 2) 3',
      'add is given more arguments than it takes',
    ],
    [
      '+ on strings',
      'val s = "Hello, " + "world"',
      '+ adds numbers, but here it is used on strings; strings are joined with ^',
    ],
    [
      '+ on strings, found through ^',
      'fun f (x, y) = (print "adding\\n"; x + y) ^ "!"',
      '+ adds numbers, but here it is used on strings; strings are joined with ^',
    ],
    [
      'raise of a string',
      'fun fail () = raise "bad input"',
      'raise needs an exception (a value of type exn), but "bad input" is a string',
    ],
    ['annotated val binding', 'val c : char = "c"', 'c is declared as a char, but "c" is a string'],
    [
      'tuple sizes',
      'fun fst3 (a, _, _) = a\nval x = fst3 (1, 2)',
      "fst3 expects a 3-tuple of type 'b * 'c * 'd, but (1, 2) is a pair of type int * int",
    ],
    [
      'the result of a fn passed to List.filter',
      'val evens = List.filter (fn x => x mod 2) [1, 2, 3]',
      'This fn must return a bool, but its body x mod 2 is an int',
    ],
    [
      'a pattern against an earlier pattern',
      'fun f x = case x of [] => 0 | SOME y => 1',
      'The pattern SOME y is an option, but an earlier pattern, [], is a list',
    ],
    [
      'clause results that are pairs: whole pairs, not components',
      'fun f true = (1, true) | f false = (1, "a")',
      'The clauses of f return different types: int * bool and int * string',
    ],
    [
      'a clause result through a let',
      'fun f true = (1, true) | f false = let val p = (1, "a") in p end',
      'The clauses of f return different types: int * bool and int * string',
    ],
    [
      'if branches that are pairs',
      'fun f x = if x then (1, true) else (1, "a")',
      'The branches of this if have different types: int * bool and int * string',
    ],
    [
      'case arms that are pairs',
      'fun f x = case x of true => (1, true) | false => (1, "a")',
      'The arms of this case return different types: int * bool and int * string',
    ],
    [
      'fn arms that are pairs',
      'val f = fn true => (1, true) | false => (1, "a")',
      'The arms of this fn return different types: int * bool and int * string',
    ],
    [
      'a tuple for a function of one argument is just the wrong argument',
      'fun f x = x + 1\nval a = f (true, false)',
      'f expects an int, but (true, false) is a pair of type bool * bool',
    ],
    [
      'a tuple for a function on lists',
      'fun firstTwo (x :: y :: _) = (x, y)\nval p = firstTwo (1, 2, 3)',
      'firstTwo expects a list, but (1, 2, 3) is a 3-tuple of type int * int * int',
    ],
    [
      'polymorphic types read without their variables',
      'val n = length "hello"',
      'length expects a list, but "hello" is a string',
    ],
  ];
  for (const [name, source, message] of cases)
    it(name, () => {
      expect(only(source).message).toBe(message);
    });
});

describe('explanations', () => {
  it('say where whole types differ', () => {
    expect(only('val lens = map size [1, 2, 3]').detail).toContain(
      'The two types differ where one has string and the other has int.',
    );
  });

  it('name each branch with its own type, and say where they differ', () => {
    const cases: [string, string, string][] = [
      [
        'fun f true = (1, true) | f false = (1, "a")',
        'An earlier clause returns',
        'this clause returns',
      ],
      ['fun f x = if x then (1, true) else (1, "a")', 'The then branch', 'the else branch'],
      [
        'fun f x = case x of true => (1, true) | false => (1, "a")',
        'An earlier arm returns',
        'this arm returns',
      ],
      [
        'val f = fn true => (1, true) | false => (1, "a")',
        'An earlier arm returns',
        'this arm returns',
      ],
    ];
    for (const [source, earlier, later] of cases) {
      const d = only(source).detail;
      expect(d, source).toMatch(
        new RegExp(`${earlier} \\(1, true\\),? (which )?is a pair of type int \\* bool`),
      );
      expect(d, source).toMatch(
        new RegExp(`${later} \\(1, "a"\\),? (which )?is a pair of type int \\* string`),
      );
      expect(d, source).toContain(
        'The two types differ where one has bool and the other has string.',
      );
    }
  });

  it('label the rewrite they suggest like the fix that makes it', () => {
    expect(only('fun add x y = x + y\nval s = add (1, 2)').detail).toContain(
      'Likely fix: write add 1 2 instead of add (1, 2).',
    );
    expect(only('fun add (x, y) = x + y\nval s = add 1 2').detail).toContain(
      'Likely fix: write add (1, 2) instead of add 1 2.',
    );
    // Passing them one at a time leaves the other error, so it is not a verified fix.
    expect(typeErrors('fun add x y = x + y\nval s = add (1, 2) + "a"')[0]!.detail).toContain(
      'Possible fix: write add 1 2 instead of add (1, 2).',
    );
  });

  it('explain an instance of a polymorphic function from the other component', () => {
    const d = only('fun snoc (xs, x) = xs :: x\nval l = snoc ([1, 2], 3)');
    expect(d.message).toBe(
      'snoc expects an int list list as the second component of its argument, but 3 is an int',
    );
    expect(d.detail).toContain(
      "snoc has type 'a * 'a list -> 'a list. Its first component [1, 2] is an int list, so the second component must be an int list list.",
    );
  });

  it('name the other operand of a comparison', () => {
    expect(only('fun f s = String.sub (s, 0) = "a"').detail).toContain(
      'The left operand String.sub (s, 0) is a char.',
    );
  });

  it('never capitalize code at the start of a sentence', () => {
    expect(only('fun f n = if n mod 2 then 1 else 0').detail).toBe(
      'if chooses a branch with a bool. n mod 2 has type int.',
    );
  });

  it('trace a placeholder type back to the value restriction', () => {
    const d = only('val idList = map (fn x => x)\nval l = idList [1, 2, 3]');
    expect(d.message).toBe('idList expects a ?.X1 list, but [1, 2, 3] is an int list');
    expect(d.detail).toContain('value restriction');
    expect(d.detail).toContain('fun idList x = ... x');
  });

  it('give an exception constructor its argument', () => {
    expect(only('fun fail () = raise Fail').detail).toContain('as in raise Fail "message"');
  });
});

describe('evidence', () => {
  it('states a written binding type as its own reason', () => {
    expect(only('val c : char = "c"').conflict?.expectedEvidence.summary).toBe(
      'you wrote c : char',
    );
  });

  it('gives a pattern its type from the pattern alone', () => {
    const d = only('fun describe x = case x of [] => "empty" | SOME y => "one"');
    expect(d.conflict?.actualEvidence.summary).toBe('SOME y is an option');
  });

  it('never explains a type by a step that only found another unknown', () => {
    const d = only('fun upto n = if n = 0 then [] else upto (n - 1) @ n');
    expect(d.conflict?.expectedEvidence.summary).not.toMatch(/makes it a value of type/);
  });

  it('says what mod does', () => {
    expect(only('fun evens xs = List.filter xs (fn x => x mod 2 = 0)').detail).toContain(
      'x mod 2 takes the remainder of x divided by 2',
    );
  });

  it('names the written type when a type variable meets a specific type', () => {
    const d = only("val f : 'a -> 'a = fn x => x + 1");
    expect(d.message).toBe("'a must stay fully general, but this code makes it int");
    expect(d.detail).not.toMatch(/Here f : /);
  });

  it('states a written type as its own reason', () => {
    const d = only('val count = ref 0\nfun current () : int = count');
    expect(d.conflict?.expectedEvidence.steps.map((s) => s.text)).toEqual([
      'you wrote the result type int for current',
    ]);
  });

  it('says what andalso needs', () => {
    expect(
      only('fun f (a : bool, b : int) = a andalso b + 1').conflict?.expectedEvidence.summary,
    ).toBe('andalso needs two bools');
  });
});

describe('fixes', () => {
  const titles = (source: string) => only(source).fixes.map((f) => f.title);

  it('turn a word into the value it names', () => {
    expect(titles('fun sign n = if n > 0 then 1 else if n < 0 then ~1 else "zero"')).toContain(
      'Use 0 (an int) instead of "zero": 0',
    );
  });

  it('drop a conversion that made the wrong type', () => {
    expect(titles('fun area (w, h) : int = let val a = w * h in Int.toString a end')[0]).toBe(
      'Use a itself, without Int.toString: a',
    );
  });

  it('take both arguments of a fn given to foldl as one pair', () => {
    const src = 'val total = foldl (fn x => fn acc => x + acc) 0 [1, 2, 3]';
    const ds = typeErrors(src);
    expect(ds.length).toBeGreaterThan(0);
    for (const d of ds) {
      expect(d.fixes[0]?.title).toBe(
        'Take both arguments as one pair: foldl (fn (x, acc) => x + acc)',
      );
      expect(src.slice(d.suspects[0]!.span.start, d.suspects[0]!.span.end)).toBe(
        'fn x => fn acc => x + acc',
      );
    }
    expect(ds.find((d) => d.code === 'OVERLOAD_MISMATCH')?.detail).toContain(
      'foldl gives its function one pair, but this fn takes its arguments one at a time, so x is the whole pair.',
    );
  });

  it.each([
    ['fun double x = 2 x', 'Multiply with *: 2 * x'],
    [
      'exception NotFound\nfun find [] = raise NotFound 0\n  | find (x :: xs) = x',
      'Drop 0, since NotFound takes no argument: NotFound',
    ],
    [
      'fun shout s = implode (explode s @ "!")',
      'Turn "!" into a list of characters with explode: explode s @ explode "!"',
    ],
    [
      'fun getOr (NONE, d : int) = d\n  | getOr (SOME x, d) = SOME x',
      'Use x itself, without SOME: x',
    ],
    [
      'val strs = map Int.toString [1.5, 2.5]',
      'Use Real.toString instead of Int.toString: map Real.toString',
    ],
    [
      'fun incAll [] = []\n  | incAll (x :: xs) = x + 1 + incAll xs',
      'Put x + 1 in front of the list with ::, not +: x + 1 :: incAll xs',
    ],
    ['fun swap (x, y) = (y, x)\nval s = swap (1, 2, 3)', 'Drop the third component 3: swap (1, 2)'],
    ['fun f n = if n mod 2 then "odd" else "even"', 'Compare n mod 2 with 0: n mod 2 = 0'],
  ])('offer a verified catalog fix: %s', (src, title) => {
    expect(only(src).fixes.map((f) => f.title)).toContain(title);
  });

  it('never take the value out of NONE', () => {
    const d = only(
      'fun findEven [] = NONE\n  | findEven (x :: xs) = if x mod 2 = 0 then x else findEven xs',
    );
    expect(d.fixes[0]?.title).toBe('Wrap x in SOME: (SOME x)');
    const text = [...d.fixes.map((f) => f.title), ...d.suspects.map((s) => s.rationale)].join('\n');
    expect(text).not.toMatch(/option NONE|valOf NONE/);
  });

  it('blame the body of a fn that returns the wrong type before the function it is passed to', () => {
    const src = 'val evens = List.filter (fn x => x mod 2) [1, 2, 3]';
    const d = only(src);
    const top = d.suspects[0]!;
    const body = src.indexOf('x mod 2');
    expect(top.span.start).toBeGreaterThanOrEqual(body);
    expect(top.span.end).toBeLessThanOrEqual(body + 'x mod 2'.length);
    // A test that compares the int with 0 makes it a bool.
    expect(d.fixes.map((f) => f.title)).toContain('Compare x mod 2 with 0: x mod 2 = 0');
  });

  it('never offer a stand-in value as a fix', () => {
    const d = only('fun f opt = case opt of NONE => "nothing" | SOME n => n + 1');
    expect(d.fixes.map((f) => f.title).join('\n')).not.toMatch(/Use 0, an int/);
    expect(d.suspects.map((s) => s.rationale)).toContain(
      'If the rest of the code is right, "nothing" should be an int, not a string.',
    );
  });
});

describe('every public corpus error gets a specific explanation', () => {
  const dir = join(__dirname, '../../../../tests/corpus/public/errors');
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith('.sml'))
    .sort())
    it(name, () => {
      for (const d of typeErrors(readFileSync(join(dir, name), 'utf8'))) {
        expect(d.message).not.toMatch(/^(This code does not type check|Expected )/);
        expect(d.detail.length).toBeGreaterThan(0);
        expect(d.detail).not.toMatch(/\. [A-Z][a-z]*'? (has type|is an?) /);
        for (const f of d.fixes) expect(f.title).not.toMatch(/^Use \S+, an? /);
      }
    });
});
