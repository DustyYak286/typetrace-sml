/**
 * Every statement an explanation makes must be exactly true, and "What
 * SML/NJ says" must be SML/NJ 110.99.3's own text. Each case was checked
 * against SML/NJ 110.99.3; the programs are ours (not taken from anywhere).
 */
import { describe, expect, it } from 'vitest';
import { check } from '../../src/check/index.js';
import type { Diagnostic } from '../../src/contracts/diagnostics.js';
import { printType, TypeNamer } from '../../src/types/print.js';

function errors(source: string): Diagnostic[] {
  return check(source).diagnostics.filter((d) => d.severity === 'error');
}

function only(source: string): Diagnostic {
  const ds = errors(source);
  expect(ds.map((d) => d.message)).toHaveLength(1);
  return ds[0]!;
}

/** The conflict and its evidence, as the website shows them. */
function conflict(d: Diagnostic) {
  const namer = new TypeNamer();
  const c = d.conflict!;
  return {
    expected: printType(c.expected, { namer }),
    actual: printType(c.actual, { namer }),
    expectedSays: c.expectedEvidence.steps.map((s) => s.text),
    actualSays: c.actualEvidence.steps.map((s) => s.text),
  };
}

/** SML/NJ's message with its declaration on one line, as the engine gives it. */
const nj = (...lines: string[]) => lines.join('\n');

describe('val p = e: the pattern is checked against the expression (ERR-01)', () => {
  it('states the expression side as the expression and the pattern side as the pattern', () => {
    const d = only('val (a, b) = 1');
    expect(d.message).toBe("The pattern (a, b) is a pair of type 'a * 'b, but 1 is an int");
    expect(conflict(d)).toEqual({
      expected: 'int',
      actual: "'a * 'b",
      expectedSays: ['1 is an int literal'],
      actualSays: ["the binding pattern (a, b) is a pair of type 'a * 'b"],
    });
    expect(d.smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        "  pattern:    'Z * 'Y",
        "  expression:    'X[INT]",
        '  in declaration: (a,b) = 1',
      ),
    );
  });

  it('never calls the expression a pair when the pattern is one', () => {
    const d = only('val (a, b) = (1, 2, 3)');
    expect(d.message).toBe(
      "(a, b) is a pair of type 'a * 'b, but a 3-tuple of type int * int * int is expected here",
    );
    expect(d.smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [tycon mismatch]',
        "  pattern:    'Z * 'Y",
        "  expression:    'X[INT] * 'W[INT] * 'V[INT]",
        '  in declaration: (a,b) = (1,2,3)',
      ),
    );
  });

  it('names the piece of the pattern and the matching piece of the expression', () => {
    const d = only('val (a, SOME b) = (1, 2)');
    expect(conflict(d)).toEqual({
      expected: 'int',
      actual: "'a option",
      expectedSays: ['2 is an int literal'],
      actualSays: ['the binding pattern SOME b is an option'],
    });
    expect(d.smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        "  pattern:    'Z[INT] * 'Y option",
        "  expression:    'Z[INT] * 'X[INT]",
        '  in declaration: (a,SOME b) = (1,2)',
      ),
    );
  });

  it('reports a record pattern and an annotated pattern the way SML/NJ does', () => {
    expect(only('val {a=x} = {b=1}').smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [tycon mismatch]',
        "  pattern:    {a:'Z}",
        "  expression:    {b:'Y[INT]}",
        '  in declaration: {a=x} = {b=1}',
      ),
    );
    const d = only('val (x, y) : int * bool = (1, 2)');
    expect(conflict(d).expectedSays).toEqual(['2 is an int literal']);
    expect(conflict(d).actualSays).toEqual(['you wrote (x, y) : int * bool']);
    expect(d.smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        '  pattern:    int * bool',
        "  expression:    int * 'Z[INT]",
        '  in declaration: (x,y) : int * bool = (1,2)',
      ),
    );
  });

  it('reports a pattern that fits on its own as the whole pattern against the whole value', () => {
    expect(only('val SOME (a, b) = SOME 1').smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        "  pattern:    ('Z * 'Y) option",
        "  expression:    'X[INT] option",
        '  in declaration: SOME (a,b) = SOME 1',
      ),
    );
    expect(only('val (true :: _) = [1]').smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        '  pattern:    bool list',
        "  expression:    'Z[INT] list",
        '  in declaration: true :: _ = 1 :: nil',
      ),
    );
    expect(only('val (a, 0w1) = (1, 2)').smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [overload - bad instantiation]',
        "  pattern:    'Z[INT] * 'Y[WORD]",
        "  expression:    'Z[INT] * 'X[INT]",
        '  in declaration: (a,0w1) = (1,2)',
      ),
    );
  });

  it('reports one error for one val pattern, as SML/NJ unifies it once', () => {
    expect(errors('val (NONE, NONE) = (1, 2)')).toHaveLength(1);
  });

  it('types a pattern bottom-up and reports the constructor whose argument does not fit', () => {
    const expected = nj(
      'constructor and argument do not agree in pattern [overload - bad instantiation]',
      "  constructor: 'a * 'a list -> 'a list",
      "  argument:    'Z[INT] * bool list",
      '  in pattern: 1 :: true :: nil',
    );
    expect(only('fun f [1, true] = 0').smlnjMessage).toBe(expected);
    expect(only('fun f (x :: 1 :: [true]) = 0').smlnjMessage).toBe(expected);
    expect(only('fun f (SOME 1 :: [true]) = 0').smlnjMessage).toBe(
      nj(
        'constructor and argument do not agree in pattern [tycon mismatch]',
        "  constructor: 'a * 'a list -> 'a list",
        "  argument:    'Z[INT] option * bool list",
        '  in pattern: SOME 1 :: true :: nil',
      ),
    );
    expect(only('datatype t = A of int\nfun f (A true) = 1').smlnjMessage).toBe(
      nj(
        'constructor and argument do not agree in pattern [tycon mismatch]',
        '  constructor: int -> t',
        '  argument:    bool',
        '  in pattern: A true',
      ),
    );
  });
});

describe('a sentence that names code gives the type of that code (ERR-02)', () => {
  it('names a case object and a pattern with their own types', () => {
    const d = only('val x = case SOME 1 of SOME true => 1 | _ => 2');
    expect(d.message).toBe(
      'The pattern SOME true is a bool option, but the value being matched, SOME 1, is an int option',
    );
    expect(conflict(d).actualSays).toEqual(['the pattern SOME true is a bool option']);
    const l = only('val x = case [1] of [true] => 1 | _ => 2');
    expect(l.message).toBe(
      'The pattern [true] is a bool list, but the value being matched, [1], is an int list',
    );
  });

  it('names an annotated expression with its own type and the whole written type', () => {
    const d = only('val x = SOME 1 : bool option');
    expect(d.message).toBe('SOME 1 is an int option, but you wrote that it is a bool option');
    const l = only('val x = ([true] : int list)');
    expect(l.message).toBe('[true] is a bool list, but you wrote that it is an int list');
    expect(l.smlnjMessage).toBe(
      nj(
        'expression does not match constraint [tycon mismatch]',
        '  expression: bool list',
        '  constraint: int list',
        '  in expression: true :: nil: int list',
      ),
    );
  });

  it('names a result annotation whole', () => {
    const d = only('fun f x : int list = [true]');
    expect(d.message).toBe(
      'f is declared to return an int list, but its body [true] is a bool list',
    );
    expect(d.smlnjMessage).toBe(
      nj(
        'right-hand-side of clause does not agree with function result type [tycon mismatch]',
        '  expression:  bool list',
        '  result type:  int list',
        '  in declaration: f = (fn x => true :: nil: int list)',
      ),
    );
  });

  it('names an operand of :: with its own type', () => {
    const d = only('val x = [1] :: [2]');
    expect(conflict(d).actualSays).toEqual(['the right operand [2] is an int list']);
  });

  it('names an argument with its own type', () => {
    const d = only('fun f (x : bool option) = x\nval y = f (SOME 1)');
    expect(conflict(d).actualSays.at(-1)).toBe('so the argument SOME 1 is an int option');
  });
});

describe("a handler's pattern must match exceptions (ERR-03)", () => {
  it('says so, and reports both errors SML/NJ gives', () => {
    const ds = errors('val x = 1 handle true => 2');
    expect(ds.map((d) => d.message)).toEqual([
      "This handler's patterns match bools, but its hidden last rule matches exceptions",
      "A handler's pattern must match an exception, but true is a bool",
    ]);
    expect(ds.map((d) => d.smlnjMessage)).toEqual([
      nj(
        'types of rules do not agree [tycon mismatch]',
        "  earlier rule(s): bool -> 'Z[INT]",
        "  this rule: exn -> 'Y",
        '  in rule: exn => raise exn',
      ),
      nj(
        'handler domain is not exn [tycon mismatch]',
        '  handler domain: bool',
        `  in expression: 1\n  handle${' '.repeat(1003)}true => 2| exn => raise exn`,
      ),
    ]);
    const d = ds[1]!;
    expect(conflict(d)).toEqual({
      expected: 'exn',
      actual: 'bool',
      expectedSays: ['a handler matches exceptions, values of type exn'],
      actualSays: ['the pattern true is a bool'],
    });
    // Never a claim about the handled expression or the handler's result.
    for (const x of ds) expect(`${x.message} ${x.detail}`).not.toMatch(/returns|handled/);
  });

  it('keeps an integer pattern overloaded, as SML/NJ does', () => {
    const ds = errors('fun f x = x handle 1 => x');
    expect(ds.map((d) => d.smlnjMessage!.split('\n')[0])).toEqual([
      'types of rules do not agree [overload - bad instantiation]',
      'handler domain is not exn [overload - bad instantiation]',
    ]);
    expect(ds[1]!.smlnjMessage).toContain("handler domain: 'Z[INT]");
  });

  it('compares a later handler pattern with the first one', () => {
    const d = only('val x = 1 handle Div => 2 | true => 3');
    expect(d.message).toBe(
      'The patterns of this handler match different types: Div is an exn, but true is a bool',
    );
    expect(d.smlnjMessage).toBe(
      nj(
        'types of rules do not agree [tycon mismatch]',
        "  earlier rule(s): exn -> 'Z[INT]",
        "  this rule: bool -> 'Y[INT]",
        '  in rule: true => 3',
      ),
    );
  });

  it("keeps a handler's integer result overloaded", () => {
    expect(only('val x = 1 handle _ => "a"').smlnjMessage).toBe(
      nj(
        'expression and handler do not agree [overload - bad instantiation]',
        "  body:          'Z[INT]",
        '  handler range:          string',
        `  in expression: 1\n  handle${' '.repeat(1003)}_ => "a"| exn => raise exn`,
      ),
    );
  });
});

describe('only the Basis operator is described as the Basis operator (ERR-09)', () => {
  it('describes a program-defined + by its own type', () => {
    const d = only('val op + = fn (x : string, y : string) => x ^ y\nval a = 1 + "x"');
    expect(d.message).toBe('The left operand of + must be a string, but 1 is an int');
    expect(d.detail).toMatch(
      /^\+ here is the \+ defined on line 1, which takes a pair of type string \* string\./,
    );
    expect(d.smlnjMessage).toBe(
      nj(
        'operator and operand do not agree [overload - bad instantiation]',
        '  operator domain: string * string',
        "  operand:         'Z[INT] * string",
        '  in expression: 1 + "x"',
      ),
    );
  });

  it('describes a program-defined ^ and div by their own types', () => {
    const c = only('val op ^ = fn (x : int, y : int) => x + y\nval a = 1 ^ true');
    expect(`${c.message} ${c.detail}`).not.toContain('joins two strings');
    expect(c.smlnjMessage).toContain('operator domain: int * int');
    const d = only('val op div = fn (x : string, y : string) => x ^ y\nval a = "x" div 1');
    expect(`${d.message} ${d.detail}`).not.toContain('two ints');
    expect(d.smlnjMessage).toBe(
      nj(
        'operator and operand do not agree [overload - bad instantiation]',
        '  operator domain: string * string',
        "  operand:         string * 'Z[INT]",
        '  in expression: "x" div 1',
      ),
    );
  });

  it('still explains the Basis + on strings', () => {
    expect(only('val s = "a" + "b"').message).toBe(
      '+ adds numbers, but here it is used on strings; strings are joined with ^',
    );
  });
});

describe('"What SML/NJ says" is SML/NJ\'s own text (ERR-12, ERR-13)', () => {
  it('types each rule of a fn on its own and unifies the rules', () => {
    expect(only('val f = fn 1 => 0 | true => 1').smlnjMessage).toBe(
      nj(
        'types of rules do not agree [overload - bad instantiation]',
        "  earlier rule(s): 'Z[INT] -> 'Y[INT]",
        "  this rule: bool -> 'X[INT]",
        '  in rule: true => 1',
      ),
    );
  });

  it('types each clause of a curried fun as a rule, with its own variables', () => {
    expect(only('fun f 0 y = y | f true y = y').smlnjMessage).toBe(
      nj(
        'types of rules do not agree [overload - bad instantiation]',
        "  earlier rule(s): 'Z[INT] * 'Y -> 'Y",
        "  this rule: bool * 'X -> 'X",
        '  in rule: (true,y) => y',
      ),
    );
    expect(only('fun f 0 y = y + 1 | f true y = y').smlnjMessage).toBe(
      nj(
        'types of rules do not agree [overload - bad instantiation]',
        "  earlier rule(s): 'Z[INT] * 'Y[INT] -> 'Y[INT]",
        "  this rule: bool * 'X -> 'X",
        '  in rule: (true,y) => y',
      ),
    );
    expect(only('fun f (SOME x) y = x | f 0 y = y').smlnjMessage).toBe(
      nj(
        'types of rules do not agree [overload - bad instantiation]',
        "  earlier rule(s): 'Z option * 'Y -> 'Z",
        "  this rule: 'X[INT] * 'W -> 'W",
        '  in rule: (0,y) => y',
      ),
    );
  });

  it('compares the clauses of a one-parameter fun by their patterns', () => {
    expect(only('fun f [] = 0 | f (SOME x) = 1').smlnjMessage).toBe(
      nj(
        'parameter or result constraints of clauses do not agree [tycon mismatch]',
        "  this clause:      'Z option -> 'Y",
        "  previous clauses:      'X list -> 'Y",
        '  in declaration: f = (fn nil => 0  | SOME x => 1)',
      ),
    );
  });

  it('shows the written type of a val pattern and a word literal as overloaded', () => {
    expect(only('val x : int list = [true]').smlnjMessage).toBe(
      nj(
        'pattern and expression in val dec do not agree [tycon mismatch]',
        '  pattern:    int list',
        '  expression:    bool list',
        '  in declaration: x : int list = true :: nil',
      ),
    );
    const d = only('val x = 0w1 div 2.0');
    expect(d.smlnjMessage).toBe(
      nj(
        'operator and operand do not agree [overload - bad instantiation]',
        "  operator domain: 'Z[WORD] * 'Z[WORD]",
        "  operand:         'Z[WORD] * real",
        '  in expression: 0w1 div 2.0',
      ),
    );
    expect(d.detail).toContain('div here works on two words');
  });

  it('prints op - applied to a pair as SML/NJ does, its literal still overloaded', () => {
    expect(only('fun g x = op - (1, x) ^ "a"').smlnjMessage).toBe(
      nj(
        'operator and operand do not agree [overload - bad instantiation]',
        '  operator domain: string * string',
        "  operand:         'Z[INT] * string",
        '  in expression: 1 - x ^ "a"',
      ),
    );
  });

  it("names an equality variable against a written 'a, and against a type without equality", () => {
    expect(only("fun f (x : 'a) = x = x").smlnjMessage).toMatch(/^.*\[UBOUND match\]/);
    expect(only("fun f (x : 'a list) = x = x").smlnjMessage).toMatch(
      /^.*\[equality type required\]/,
    );
  });

  it('gives the syntax error SML/NJ gives for a real constant in a pattern, and nothing else', () => {
    const real = (src: string) => {
      const ds = check(src).diagnostics;
      expect(ds.map((d) => d.message)).toEqual(['a real number cannot be used as a pattern']);
      return ds[0]!;
    };
    const d = real('val f = fn 1.0 => 1 | _ => 2');
    expect(d.smlnjMessage).toBe('syntax error: replacing  REAL with  WILD');
    // A variable or _ matches a real: only a constant needs =.
    expect(d.detail).not.toMatch(/Patterns compare with =/);
    expect(d.detail).toContain('A variable or _ can still match a real');
    expect(real('fun f 1.0 = 1 | f _ = 2').smlnjMessage).toBe('syntax error: inserting  EQUALOP');
    expect(real('val (x, 1.0) = (1, 1.0)').smlnjMessage).toBe(
      'syntax error: replacing  VAL with  EQUALOP',
    );
    expect(real('val SOME 1.0 = SOME 1.0').smlnjMessage).toBe('syntax error: inserting  EQUALOP');
    expect(real('fun g x = let val 1.0 = x in 0 end').smlnjMessage).toBe(
      'syntax error: replacing  REAL with  WILD',
    );
    // SML/NJ stops at the syntax error: no type error or warning follows from it.
    real('val x = 1 handle Fail 1.0 => 2');
    real('val x = let fun f 1.0 = 1 in f end');
  });
});

describe("fixes keep the student's text (ERR-10)", () => {
  it('shows string literals in a title exactly as written', () => {
    const d = only('fun h x = "a  b" ^ x\nval y = h ("c  d" ^ 1)');
    for (const f of d.fixes) expect(f.title).not.toMatch(/"c d"/);
    expect(d.fixes.some((f) => f.title.includes('"c  d"'))).toBe(true);
  });
});

describe('fixes across suspects (ERR-15)', () => {
  it("offers each suspect's best fix, and never one that throws a parameter away", () => {
    const d = only('fun f (x : int) xs = x @ xs');
    expect(d.fixes.map((f) => f.title)).toEqual([
      'Put x in a list: [x] @ xs',
      'Use :: to put x in front: x :: xs',
    ]);
    expect(d.fixes.map((f) => d.suspects[f.suspect!]!.span)).toEqual([
      d.suspects[0]!.span,
      d.suspects[1]!.span,
    ]);
  });

  it('still offers a misspelled name when the other one stays in use', () => {
    const d = only('fun sum [] = 0\n  | sum (x :: xs) = x + sum x');
    expect(d.fixes.map((f) => f.title)).toContain('Use xs instead of x: sum xs');
  });
});

describe('a fix names its suspect and its action (contract)', () => {
  it('puts each fix under the suspect it edits', () => {
    const d = only('val x = [1] :: [2]');
    const under = (title: string) => {
      const f = d.fixes.find((x) => x.title.startsWith(title))!;
      return d.suspects[f.suspect!]!.span;
    };
    // The element in front is [1]'s fix, not ::'s.
    expect(under('Put the element itself in front')).toEqual({ start: 8, end: 11 });
    expect(under('Append two lists with @')).toEqual({ start: 12, end: 14 });
  });

  it('gives the action without the code, even when the code has ": " in it', () => {
    const d = only('val s = (1 : int) ^ "a"');
    const f = d.fixes.find((x) => x.title.startsWith('Turn'))!;
    expect(f.action).toBe('Turn 1 : int into a string');
    expect(f.title.startsWith(`${f.action}: `)).toBe(true);
  });

  it('leaves the suspect out of a fix that belongs to no one suspect', () => {
    const d = check('fun f _ = 1 | f 0 = 2').diagnostics[0]!;
    expect(d.fixes[0]!.title).toMatch(/^Move/);
    expect(d.fixes[0]!.suspect).toBeUndefined();
    expect(d.fixes[1]!.suspect).toBe(0);
  });
});

describe('list elements are named by their place and their own types (ERR-16, ERR-02)', () => {
  it('counts elements as written', () => {
    expect(only('val x = [1, "a", true]').detail).toBe(
      'All elements of a list must have the same type. The second element "a" is a string, but the third element true is a bool.',
    );
  });

  it('names elements with their whole types, not the components that differ', () => {
    const d = only('val x = [(1, "a"), ("b", 2)]');
    expect(d.message).toBe(
      'The elements of this list have different types: int * string and string * int',
    );
    expect(d.detail).toContain(
      'The first element (1, "a") is a pair of type int * string, but the second element ("b", 2) is a pair of type string * int.',
    );
  });

  it('explains a list pattern as a list, with one error, as SML/NJ', () => {
    const d = only('fun f [(1, "a"), ("b", 2)] = 0');
    expect(d.code).toBe('LIST_ELEMS_MISMATCH');
    expect(d.message).toBe(
      'The elements of this list pattern have different types: int * string and string * int',
    );
    for (const src of ['fun f [a, 1, "b"] = a', 'fun g (x :: [true, 1]) = 0']) {
      const e = only(src);
      expect(e.code).toBe('LIST_ELEMS_MISMATCH');
      const says = [...conflict(e).expectedSays, ...conflict(e).actualSays].join(' | ');
      expect(says).not.toMatch(/argument of the constructor/);
    }
  });
});

describe('a flexible record allows other fields (ERR-11)', () => {
  it('says what #a needs, and never calls the other fields extra', () => {
    const d = only('val x = #a {b=1}');
    expect(d.message).toBe(
      '#a needs a record with a field a, but {b=1} is a record of type {b:int}',
    );
    expect(d.detail).not.toMatch(/extra|exactly the same field names/);
    expect(only('val x = #3 (1, 2)').message).toBe(
      '#3 needs a tuple with a component 3, but (1, 2) is a pair of type int * int',
    );
  });

  it('says what a record pattern with ... needs', () => {
    const d = only('val x = case {b=1} of {a, ...} => a');
    expect(d.message).toBe(
      'The pattern {a, ...} needs a record with a field a, but {b=1} is a record of type {b:int}',
    );
    expect(d.detail).not.toMatch(/extra/);
  });

  it('still lists missing and extra fields between two closed records', () => {
    expect(only('val x = (fn {a, b} => a) {a=1, c=2}').message).toMatch(/\(missing b; extra c\)$/);
  });
});

describe('the patterns of a fn give its argument a type', () => {
  it('never calls the fn itself a bool', () => {
    const d = only('val f = fn 1 => 0 | true => 1');
    const says = [...conflict(d).expectedSays, ...conflict(d).actualSays].join(' | ');
    expect(says).not.toMatch(/so fn .* : bool/);
    expect(conflict(d).actualSays).toEqual(['this clause true is a bool']);
  });
});

describe('a curried function used with too few arguments in its own declaration', () => {
  it('says so in the second error SML/NJ gives, never that [] is a function', () => {
    const ds = errors('fun map f [] = []\n  | map f (x :: xs) = f x :: map xs');
    expect(ds).toHaveLength(2);
    const d = ds[1]!;
    expect(d.message).toBe(
      'map takes 2 arguments, but map xs gives it fewer and uses the result as a list',
    );
    const says = [...conflict(d).expectedSays, ...conflict(d).actualSays].join(' | ');
    expect(says).not.toMatch(/\[\] is a function/);
    expect(d.fixes[0]!.title).toBe('Pass f along in the recursive call: f x :: map f xs');
  });
});

describe('fixes a student would make', () => {
  it('groups a function with its argument rather than putting the function in a list', () => {
    const d = only('fun second xs = hd tl xs');
    expect(d.fixes.map((f) => [f.title, f.confidence])).toEqual([
      ['Add parentheses: hd (tl xs)', 'likely'],
      ['Swap the arguments tl and xs: hd xs tl', 'possible'],
    ]);
    expect(d.fixes[0]!.action).toBe('Add parentheses');
  });

  it('never replaces print with Int.toString, which prints nothing', () => {
    const d = only('val _ = print 5');
    expect(d.fixes.map((f) => f.title)).toEqual([
      'Turn 5 into a string: print (Int.toString 5)',
      'Pass a string literal: print "5"',
    ]);
  });
});

describe('evidence states what the code itself says', () => {
  it('a function takes its whole parameter type', () => {
    const d = only('val b = List.exists (fn x => x) [1, 2]');
    expect(d.detail).toContain('List.exists, which takes a function of type');
    expect(d.detail).not.toMatch(/List\.exists, which takes a bool/);
  });

  it('a pattern makes a name a list, not a use of the name', () => {
    expect(only('fun dup (l as x :: _) = x :: l + 1').detail).toContain(
      "l has type 'b list because the argument of dup is matched against the pattern l as x :: _",
    );
  });

  it('an operand that is a fn is described by what it returns', () => {
    expect(only('val f = (fn x => x + 1) o (fn s => s ^ "a")').message).toBe(
      'The right operand of o is a fn that must return an int, but it returns s ^ "a", which is a string',
    );
  });

  it("a constructor's argument of a fixed type is not overloaded in SML/NJ's text", () => {
    expect(
      only('exception Bad of int\nval y = (raise Bad 1) handle Bad s => s ^ "!"').smlnjMessage,
    ).toBe(
      'operator and operand do not agree [tycon mismatch]\n  operator domain: string * string\n  operand:         int * string\n  in expression: s ^ "!"',
    );
  });
});

describe('the Basis arithmetic never "works on" strings', () => {
  it('says + is used on strings, not that it works on them', () => {
    const ds = errors('fun f (x : int option) = case x of SOME y => y + "1" | NONE => 0');
    const says = ds.flatMap((d) => [...conflict(d).expectedSays, ...conflict(d).actualSays]);
    expect(says.join(' | ')).not.toMatch(/\+ here works on (two )?strings/);
    expect(says.join(' | ')).toMatch(/\+ is used here on (two )?strings/);
  });
});
