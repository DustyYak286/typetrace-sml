/**
 * Syntax errors a student is likely to make: each gets a specific,
 * plain-English message at the right place, and parsing recovers so one
 * mistake does not hide the rest of the program.
 */
import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '../../src/contracts/diagnostics.js';
import { forEachNode } from '../../src/ast/nodes.js';
import { parse } from '../../src/parse/index.js';
import { invariantViolations, recovered, topDec } from './helpers.js';

interface Seen {
  readonly code: string;
  readonly at: string;
  readonly message: string;
}

function errors(src: string): Seen[] {
  const r = parse(src);
  expect(invariantViolations(src, r)).toEqual([]);
  for (const d of r.diagnostics) expectWellFormed(d);
  return r.diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => ({ code: d.code, at: src.slice(d.span.start, d.span.end), message: d.message }));
}

function expectWellFormed(d: Diagnostic): void {
  expect(d.message.length).toBeGreaterThan(0);
  expect(d.detail.length).toBeGreaterThan(0);
  expect(d.message + d.detail).not.toMatch(/undefined|\[object|NaN/);
  expect(['lex', 'parse']).toContain(d.phase);
}

/** The single error of `src`. */
function only(src: string): Seen {
  const es = errors(src);
  expect(es, JSON.stringify(es)).toHaveLength(1);
  return es[0] as Seen;
}

describe('=> versus =', () => {
  it('in a case rule', () => {
    expect(only('val x = case y of 0 = 1 | _ = 2')).toMatchObject({
      code: 'PARSE_UNEXPECTED_TOKEN',
      at: '=',
      message: 'In a case, each rule uses =>, not =.',
    });
  });
  it('in a fn', () => {
    expect(only('val f = fn x = x + 1')).toMatchObject({
      at: '=',
      message: 'In a fn, each rule uses =>, not =.',
    });
  });
  it('in a fun clause', () => {
    expect(only('fun f x => x + 1')).toMatchObject({
      at: '=>',
      message: 'In a fun declaration, use = here, not =>.',
    });
  });
  it('in a val', () => {
    expect(only('val x => 3')).toMatchObject({
      at: '=>',
      message: 'In a val declaration, use = here, not =>.',
    });
  });
});

describe('missing keywords and closers', () => {
  it('if without else', () => {
    expect(only('fun f x = if x then 1\nval y = 2')).toMatchObject({
      code: 'PARSE_MISSING_TOKEN',
      at: '1',
      message: 'This if (line 1) has no else branch.',
    });
  });
  it('if without then', () => {
    expect(only('val x = if y 1 else 2').message).toBe('This if (line 1) is missing its then.');
  });
  it('case without of', () => {
    expect(only('val x = case y 0 => 1').message).toBe('This case (line 1) is missing its of.');
  });
  it('let without in', () => {
    expect(only('val x = let val y = 1 y end')).toMatchObject({
      at: 'end',
      message: 'This let (line 1) is missing its in.',
    });
  });
  it('let without end', () => {
    expect(only('fun f x =\n  let val y = x in y\nfun g z = z')).toMatchObject({
      at: 'fun',
      message: 'This let (line 2) is missing its end.',
    });
  });
  it('let ended by ; and end of file', () => {
    expect(only('val x = let val y = 1 in y;').message).toBe(
      'This let (line 1) is missing its end.',
    );
  });
  it('local without in', () => {
    expect(only('local val x = 1 val y = x end').message).toBe(
      'This local (line 1) is missing its in.',
    );
  });
  it('struct without end', () => {
    expect(only('structure S = struct val x = 1').message).toBe(
      'This struct (line 1) is missing its end.',
    );
  });
  it('sig without end', () => {
    expect(only('signature S = sig val x : int').message).toBe(
      'This sig (line 1) is missing its end.',
    );
  });
  it('an expression is needed between in and end', () => {
    expect(only('val x = let val y = 1 in end').message).toBe(
      'Add an expression between in and end.',
    );
  });
});

describe('brackets', () => {
  it('an unclosed parenthesis is reported at the parenthesis', () => {
    expect(only('val x = (1 + 2\nval y = 3')).toMatchObject({
      code: 'PARSE_MISSING_TOKEN',
      at: '(',
      message: 'This ( is never closed.',
    });
  });
  it('an unclosed parenthesis at the end of the file', () => {
    expect(only('val x = (1 + 2;')).toMatchObject({ at: '(', message: 'This ( is never closed.' });
  });
  it('an unclosed bracket', () => {
    expect(only('val x = [1, 2\nval y = 3')).toMatchObject({
      at: '[',
      message: 'This [ is never closed.',
    });
  });
  it('an extra closing parenthesis', () => {
    expect(only('val x = 1 + 2);')).toMatchObject({
      at: ')',
      message: 'There is no opening ( for this ).',
    });
  });
  it('an extra end', () => {
    expect(only('structure S = struct val x = 1 end end').message).toBe(
      'This end does not close anything.',
    );
  });
});

describe('fun clauses', () => {
  it('clauses with different names', () => {
    expect(only('fun len [] = 0\n  | lenght (x :: xs) = 1 + len xs')).toMatchObject({
      code: 'PARSE_CLAUSE_NAME_MISMATCH',
      at: 'lenght',
      message: 'This clause defines lenght, but the first clause defines len.',
    });
  });
  it('clauses with different numbers of arguments', () => {
    expect(only('fun f 0 = 1\n  | f x y = 2')).toMatchObject({
      code: 'PARSE_OTHER',
      message: 'This clause of f takes 2 arguments, but the first clause takes 1 argument.',
    });
  });
  it('a ; that ends the fun before its next clause', () => {
    expect(only('fun f 0 = 1;\n  | f n = n')).toMatchObject({
      at: ';',
      message: 'This ; ends the declaration too early, so the next | clause belongs to nothing.',
    });
  });
  it('a case that swallows the next clause', () => {
    expect(
      only('fun f [] = 0\n  | f (x :: xs) = case x of 0 => 1 | _ => 2\n  | f _ = 3'),
    ).toMatchObject({
      at: '|',
      message: 'This clause of f is read as part of the case on line 2.',
    });
  });
  it('a handle that swallows the next clause', () => {
    expect(only('fun f x = g x handle Div => 0\n  | f y = 1').message).toBe(
      'This clause of f is read as part of the handle on line 1.',
    );
  });
  it('a parenthesized case does not swallow anything', () => {
    expect(
      errors('fun f [] = 0\n  | f (x :: xs) = (case x of 0 => 1 | _ => 2)\n  | f _ = 3'),
    ).toEqual([]);
  });
  it('a case rule may still bind a variable with the function name', () => {
    expect(errors('fun f x = case x of f => 1 | g => 2')).toEqual([]);
  });
  it('a missing parenthesis around a cons pattern', () => {
    expect(only('fun len x :: xs = 1 + len xs')).toMatchObject({
      code: 'PARSE_OTHER',
      message: 'Put parentheses around the pattern after len.',
    });
  });
  it('a function with no arguments', () => {
    expect(only('fun f = 3')).toMatchObject({
      at: 'f',
      message: 'The function f needs at least one argument.',
    });
  });
  it('a clause that does not start with a name', () => {
    expect(only('fun (f x) = x').message).toBe(
      'A fun clause must start with the name of the function.',
    );
  });
  it('several type variables without parentheses', () => {
    expect(only("fun 'a 'b f x = x")).toMatchObject({
      at: "'b",
      message: 'Put several type variables in parentheses.',
    });
  });
});

describe('| before the first alternative', () => {
  it.each([
    ['datatype t = | A | B', 'Remove the | before the first constructor.'],
    ['val x = case y of | 0 => 1 | _ => 2', 'Remove the | before the first rule.'],
    ['val f = fn | x => x', 'Remove the | before the first rule.'],
    ['fun | f x = x', 'Remove the | before the first clause.'],
  ])('%s', (src, message) => {
    expect(only(src)).toMatchObject({ at: '|', message });
  });
});

describe('alternatives', () => {
  it('type used where datatype is meant', () => {
    const r = parse('type color = Red | Green;\nval x = 1');
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      'To define a type with constructors, use datatype, not type.',
    ]);
    expect(r.program?.decs.map(topDec)).toEqual(['(val (x 1))']);
  });
  it.each([
    ['datatype shape = Circle of real | Square of real |;', 'constructor'],
    ['fun f 0 = 1 | f n = n |;', 'clause'],
    ['val x = case y of 0 => 1 | _ => 2 |;', 'rule'],
  ])('a trailing | in %s', (src, what) => {
    expect(only(src)).toMatchObject({ at: '|', message: `Remove this |: no ${what} follows it.` });
  });
});

describe('semicolons', () => {
  it('before end in a let body', () => {
    expect(only('val x = let val y = 1; in y; end')).toMatchObject({
      at: ';',
      message: 'Remove this ; because no expression follows it.',
    });
  });
  it('an expression between let and in', () => {
    expect(
      only('fun go x =\n  let\n    print "start";\n    val y = x + 1\n  in\n    y\n  end'),
    ).toMatchObject({
      at: 'print',
      message: 'Only declarations can come between let and in.',
    });
  });
  it('before ) in a sequence', () => {
    expect(only('val x = (print "a"; 1;)')).toMatchObject({ at: ';' });
  });
  it('a top-level expression needs ; before the next declaration', () => {
    expect(only('f 3\nval x = 1')).toMatchObject({
      code: 'PARSE_MISSING_TOKEN',
      at: 'val',
      message: 'Add ; before this val: an expression at top level must end with ;.',
    });
  });
  it('a trailing comma', () => {
    expect(only('val x = [1, 2,]')).toMatchObject({
      at: ',',
      message: 'Remove this ,: nothing comes after it.',
    });
  });
});

describe('reserved words used as names', () => {
  it.each([
    ['val fun = 3', 'fun', 'fun is a reserved word, so it cannot be used as a name in a pattern.'],
    [
      'fun f (type, x) = x',
      'type',
      'type is a reserved word, so it cannot be used as a name in a pattern.',
    ],
    [
      'datatype t = A | of',
      'of',
      'of is a reserved word, so it cannot be used as a constructor name.',
    ],
    ['fun end x = x', 'end', 'end is a reserved word, so it cannot be used as a function name.'],
    [
      'val x = 1 and in = 2',
      'in',
      'in is a reserved word, so it cannot be used as a name in a pattern.',
    ],
  ])('%s', (src, at, message) => {
    expect(only(src)).toMatchObject({ at, message });
  });

  it('does not take a reserved word after = for a new declaration', () => {
    const r = parse('fun process (val, rest) = val :: rest;\nval finish = 3;');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.program?.decs.map(topDec)).toEqual(['(val (finish 3))']);
  });

  it('recovers after the reserved word without a second error', () => {
    const r = parse('val fun = 3\nval y = 2');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.program?.decs.map(topDec)).toEqual(['(val (y 2))']);
  });
});

describe('operators', () => {
  it('a negative number written with -', () => {
    expect(only('val x = -1')).toMatchObject({
      at: '-1',
      message: 'SML writes negative numbers with ~, not -: write ~1.',
    });
    expect(only('val x = 3 - -1').message).toBe(
      'SML writes negative numbers with ~, not -: write ~1.',
    );
    expect(only('val x = f (-2.5)').message).toBe(
      'SML writes negative numbers with ~, not -: write ~2.5.',
    );
  });
  it('negation written with -', () => {
    expect(only('val x = - y').message).toBe('SML writes negation with ~, not -.');
  });
  it('an infix operator with nothing on its left', () => {
    expect(only('val x = :: xs')).toMatchObject({
      at: '::',
      message: ':: is an infix operator, so it needs something on its left.',
    });
  });
  it('an infix operator with nothing on its right', () => {
    expect(only('val x = 1 +;').message).toBe('The operator + is missing its right side.');
  });
  it('a keyword expression as an operand or argument', () => {
    expect(only('val x = 1 + if b then 2 else 3')).toMatchObject({
      at: 'if',
      message: 'Put parentheses around this if expression.',
    });
    expect(only('val y = map fn x => x').message).toBe(
      'Put parentheses around this fn expression.',
    );
    expect(only('val z = x :: raise Empty').message).toBe(
      'Put parentheses around this raise expression.',
    );
  });
  it('op without a name', () => {
    expect(only('val x = op;').message).toBe('op must be followed by a name, but found ;.');
  });
  it('an infix declaration with a bad precedence', () => {
    for (const src of ['infix 10 ++', 'infix 0x0A ++', 'infixr ~1 ++']) {
      expect(only(src)).toMatchObject({
        code: 'PARSE_FIXITY',
        at: src.split(' ')[1],
        message: 'A fixity precedence must be a number from 0 to 9.',
      });
    }
  });
});

describe('patterns', () => {
  it('as with a pattern on its left', () => {
    expect(only('fun f (x :: xs as l) = l')).toMatchObject({
      code: 'PARSE_OTHER',
      message: 'The left side of as must be a single variable.',
    });
  });
  it('parentheses around the variable before as', () => {
    for (const [src, at] of [
      ['val (x) as y = 1', '(x) as'],
      ['val ((x)) as y = 1', '((x)) as'],
      ['val (x : int) as y = 1', '(x : int) as'],
      ['val (x) : int as y = 1', '(x) : int as'],
      ['val (op +) as y = 1', '(op +) as'],
      ['val f = fn (x) as y => 1', '(x) as'],
      ['val {a = (x) as y} = r', '(x) as'],
    ] as const) {
      expect(only(src)).toMatchObject({
        code: 'PARSE_OTHER',
        at,
        message: 'The variable before as cannot be in parentheses.',
      });
    }
  });
  it('a constructor given two arguments', () => {
    expect(only('fun size (Node l x r) = 1')).toMatchObject({
      message: 'A constructor in a pattern takes one argument, but Node is given 3.',
    });
  });
  it('... that is not last', () => {
    expect(only('val {..., a} = r').message).toBe('The ... must come last in a record pattern.');
  });
});

describe('literals', () => {
  it.each([
    [
      "val c = 'a'",
      "'a'",
      'PARSE_UNEXPECTED_TOKEN',
      "'a' is not a value: a quote starts a type variable.",
    ],
    ['val c = #"ab"', '#"ab"', 'LEX_BAD_CHAR', '#"ab" must contain exactly one character.'],
    ['val s = "abc', '"abc', 'LEX_UNTERMINATED_STRING', 'This string is never closed.'],
    ['val s = "a\\qb"', '\\q', 'LEX_BAD_CHAR', '\\q is not a valid escape in a string.'],
    ['val x = 1.', '1.', 'LEX_BAD_NUMBER', '1. is not a valid number.'],
    ['val x = .5', '.5', 'LEX_BAD_NUMBER', '.5 is not a valid number.'],
    [
      '(* never closed\nval x = 1',
      '(*',
      'LEX_UNTERMINATED_COMMENT',
      'This comment is never closed.',
    ],
    [
      'val r = (student).name',
      '.',
      'LEX_BAD_CHAR',
      'A dot can only appear inside a name like List.map or in a number like 3.14.',
    ],
  ])('%s', (src, at, code, message) => {
    // The lexical error explains the declaration; no second, parse-level error.
    expect(only(src)).toMatchObject({ at, code, message });
  });
});

describe('SML/NJ extensions', () => {
  it.each([['fun f (A | B) = 1', 'TypeTrace does not support or-patterns (p1 | p2) yet.']])(
    '%s',
    (src, message) => {
      expect(only(src)).toMatchObject({ code: 'PARSE_OTHER', message });
    },
  );

  it('reads vector expressions and patterns #[...] as SML/NJ does', () => {
    const r = parse('val v = #[1, 2]\nfun f #[x, _] = x | f #[] = 0\n');
    expect(r.diagnostics).toEqual([]);
    const vectors: { kind: string; elems: readonly unknown[] }[] = [];
    forEachNode(r.program!, (n) => {
      if ((n.kind === 'ListExp' || n.kind === 'ListPat') && n.vector) vectors.push(n);
    });
    expect(vectors.map((v) => `${v.kind} ${v.elems.length}`)).toEqual([
      'ListExp 2',
      'ListPat 2',
      'ListPat 0',
    ]);
    // `#[` is one token: `# [1, 2]` is not a vector (a syntax error in SML/NJ too).
    expect(parse('val v = # [1, 2]\n').diagnostics.length).toBeGreaterThan(0);
  });

  it('explains that each case pattern needs its own =>', () => {
    expect(only('val n = case c of Red | Blue => 1 | Green => 2').message).toBe(
      'Each pattern needs its own => and result.',
    );
  });
});

describe('modules', () => {
  it('a val spec with a value', () => {
    expect(only('signature S = sig val x = 3 end')).toMatchObject({
      at: '=',
      message: 'In a signature, val gives a type, not a value.',
    });
  });
  it('a fun inside a signature', () => {
    expect(only('signature S = sig fun f x = x end')).toMatchObject({
      at: 'fun',
      message: 'A signature cannot contain a fun declaration.',
    });
    expect(only('signature S = sig infix 5 ++ end').message).toBe(
      'A signature cannot contain an infix declaration.',
    );
  });
  it('a structure inside let', () => {
    expect(only('val x = let structure S = struct end in 1 end').message).toBe(
      'A structure cannot be declared inside let.',
    );
  });
  it('a symbolic name for a structure, signature or functor', () => {
    for (const [src, what] of [
      ['structure + = struct end', 'a structure name'],
      ['signature + = sig end', 'a signature name'],
      ['functor +() = struct end', 'a functor name'],
      ['functor F (+ : sig end) = struct end', 'a structure name'],
      ['signature S = sig structure + : sig end end', 'a structure name'],
    ] as const) {
      expect(only(src)).toMatchObject({
        code: 'PARSE_UNEXPECTED_TOKEN',
        at: '+',
        message: `+ cannot be ${what}.`,
      });
    }
  });
  it('* as the name of a type', () => {
    for (const src of ['type * = int', 'datatype * = A', 'signature S = sig type * end']) {
      expect(only(src)).toMatchObject({ at: '*', message: 'Expected a type name, but found *.' });
    }
  });
  it('a functor argument without parentheses', () => {
    expect(only('structure IntMax = Max IntOrd;')).toMatchObject({
      at: 'IntOrd',
      message: 'The structure declaration ends at Max, so IntOrd is left over.',
    });
    expect(parse('structure IntMax = Max IntOrd;').diagnostics[0]?.detail).toBe(
      "A functor's argument goes in parentheses. A likely fix, if Max is a functor: Max (IntOrd).",
    );
  });
  it('an expression right after a declaration, without ;', () => {
    expect(only('structure A = struct end\nprint "hi";')).toMatchObject({
      at: 'print',
      message: 'An expression at top level must start after a ;, not right after a declaration.',
    });
  });
  it('a signature inside a structure', () => {
    expect(only('structure S = struct signature T = sig end end').message).toBe(
      'A signature can only be declared at top level.',
    );
  });
});

describe('a declaration that ends too early', () => {
  it('points at its end, not at the next declaration', () => {
    expect(only('val x = case y of\nval z = 1')).toMatchObject({
      code: 'PARSE_MISSING_TOKEN',
      at: 'of',
      message: 'The declaration ends where SML expected a pattern.',
    });
    expect(only('fun f x\nval y = 2')).toMatchObject({
      at: 'x',
      message: 'The declaration ends where SML expected = between the arguments and the body.',
    });
    expect(only('val x = fn y =>\nval z = 1')).toMatchObject({
      at: '=>',
      message: 'The declaration ends where SML expected an expression.',
    });
    expect(only('val x = 1 ::\nval y = 1')).toMatchObject({
      at: '::',
      message: 'The operator :: is missing its right side.',
    });
  });
  it('names the next declaration in the detail', () => {
    expect(parse('val x = if y\nval z = 1').diagnostics[0]?.detail).toContain(
      'but found the next declaration (val, line 2)',
    );
  });
  it('after = on the line before', () => {
    expect(only('datatype t =\nval z = 1')).toMatchObject({
      at: '=',
      message: 'The declaration ends where SML expected a constructor name.',
    });
  });
  it('a trailing | before the next declaration', () => {
    expect(only('fun f 0 = 1\n  | \nval y = 1')).toMatchObject({
      at: '|',
      message: 'Remove this |: no clause follows it.',
    });
  });
  it('still calls a declaration keyword on the same line a reserved word', () => {
    expect(only('val fun = 3').message).toBe(
      'fun is a reserved word, so it cannot be used as a name in a pattern.',
    );
  });
  it('keeps the next declaration, which SML/NJ binds', () => {
    const r = parse('fun a x = if x then 1\nfun b y = y');
    expect(r.program?.decs.map(topDec)).toEqual(['(fun (b (b [y] y)))']);
  });
});

describe('recovery', () => {
  it('reports one error per broken declaration and keeps the others', () => {
    const src = [
      'val a = 1',
      'fun f x => x',
      'val b = 2',
      'val c = case b of 0 = 1',
      'fun g y = y',
    ].join('\n');
    const r = parse(src);
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      'In a fun declaration, use = here, not =>.',
      'In a case, each rule uses =>, not =.',
    ]);
    expect(r.program?.decs.map(topDec)).toEqual(recovered(src).map(topDec));
    expect(r.program?.decs.map(topDec)).toEqual([
      '(val (a 1))',
      '(val (b 2))',
      '(fun (g (g [y] y)))',
    ]);
  });

  it('resumes after a ; at the same nesting level', () => {
    const r = parse('val x = (1 +) ; val y = 2;');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.program?.decs.map(topDec)).toEqual(['(val (y 2))']);
  });

  it('finds the next declaration when a let swallowed it', () => {
    const src = 'fun f x =\n  let val y = x\n\nfun g z = z\nval w = 3';
    const r = parse(src);
    expect(r.diagnostics.map((d) => d.message)).toEqual(['This let (line 2) is missing its in.']);
    expect(recovered(src).map(topDec)).toEqual(['(fun (g (g [z] z)))', '(val (w 3))']);
    // SML/NJ reads up to the end of the file as part of the open let.
    expect(r.program?.decs).toEqual([]);
  });

  it('does not stop at declaration keywords inside a let', () => {
    const r = parse('val x = let val y = 1 +\n  val z = 2 in z end\nval ok = 1');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.program?.decs.map(topDec)).toEqual(['(val (ok 1))']);
  });

  it('blames a sig left open, not the next declaration it ran into', () => {
    const src =
      'signature S = sig\n  type t\n  val x : t\nstructure A :> S = struct type t = int val x = 1 end';
    const r = parse(src);
    expect(r.diagnostics.map((d) => d.message)).toEqual(['This sig (line 1) is missing its end.']);
    expect(r.program?.decs).toEqual([]);
    expect(recovered(src).map(topDec)).toEqual([
      '(structure (A :> S (struct (type (t int)) (val (x 1)))))',
    ]);
  });

  it('resumes at a line after a ; when a parenthesis was left open', () => {
    const src = 'fun f (x, y : int = x;\nf (1, 2);\nval z = 3';
    const r = parse(src);
    expect(r.diagnostics).toHaveLength(1);
    expect(recovered(src).map(topDec)).toEqual(['(it (f (, 1 2)))', '(val (z 3))']);
    // For SML/NJ the ( stays open to the end of the file, so nothing is bound.
    expect(r.program?.decs).toEqual([]);
  });

  it('keeps going after a lexical error', () => {
    const src = 'val s = "abc\nval t = 1';
    const r = parse(src);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['LEX_UNTERMINATED_STRING']);
    expect(recovered(src).map(topDec)).toContain('(val (t 1))');
    // For SML/NJ the string runs on to the end of the file.
    expect(r.program?.decs).toEqual([]);
  });

  it('drops a declaration that contains a lexical error', () => {
    const r = parse('val c = #"ab"\nval d = #"a"');
    expect(r.program?.decs.map(topDec)).toEqual(['(val (d #"a"))']);
  });

  it('reports an error in each of several functions', () => {
    const src = 'fun a x = if x then 1\nfun b y = y\nfun c z = (z\nfun d w = w';
    const r = parse(src);
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      'This if (line 1) has no else branch.',
      'This ( is never closed.',
    ]);
    expect(recovered(src).map(topDec)).toEqual(['(fun (b (b [y] y)))', '(fun (d (d [w] w)))']);
    // fun d is inside the ( that fun c left open.
    expect(r.program?.decs.map(topDec)).toEqual(['(fun (b (b [y] y)))']);
  });
});

it('accepts multiplication immediately before a closing parenthesis', () => {
  expect(parse('val f = foldr (op *) 1').diagnostics).toEqual([]);
});
