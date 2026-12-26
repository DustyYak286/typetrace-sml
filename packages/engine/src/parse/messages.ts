/**
 * Syntax error messages, written for students: say what is wrong in
 * plain words, point at the right place, and show the shape SML expects.
 * Every function returns a ready Diagnostic; the parser decides whether to
 * throw it (stop this declaration) or just record it.
 */
import type { FunClause, Ident, Pat, TopDec } from '../contracts/ast.js';
import type { Diagnostic, DiagnosticCode } from '../contracts/diagnostics.js';
import type { SourceFile, Span } from '../contracts/span.js';
import { RESERVED_WORDS, type Token } from './lexer.js';

function diag(
  code: DiagnosticCode,
  span: Span,
  message: string,
  detail: string,
  smlnjMessage: string | null = null,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return {
    severity,
    phase: 'parse',
    code,
    span,
    message,
    detail,
    conflict: null,
    suspects: [],
    fixes: [],
    traceRef: null,
    smlnjMessage,
  };
}

/**
 * Tokens that start the next top-level declaration, each mapped to the last
 * token before it. An error found at one of them means the declaration before
 * is unfinished, so the error points at the end of that declaration (where
 * SML/NJ's chunk with the mistake ends, too) and says it ends too early.
 */
const nextDeclaration = new WeakMap<Token, Token>();

export function noteNextDeclaration(t: Token, last: Token): void {
  nextDeclaration.set(t, last);
}

export function startsNextDeclaration(t: Token): boolean {
  return nextDeclaration.has(t);
}

/** Where to point for a token: the token itself, or the end of the declaration it follows. */
const at = (t: Token): Span => {
  const u = nextDeclaration.get(t) ?? t;
  return { start: u.start, end: u.end };
};

/** "the end of the file", "the keyword end", "x", "3", ... */
export function describe(t: Token): string {
  if (nextDeclaration.has(t)) return `the next declaration (${t.text}, line ${t.line})`;
  switch (t.kind) {
    case 'EOF':
      return 'the end of the file';
    case 'ID':
      return t.text;
    case 'TYVAR':
      return `the type variable ${t.text}`;
    case 'int':
    case 'word':
    case 'real':
      return `the number ${t.text}`;
    case 'string':
      return `the string ${t.text}`;
    case 'char':
      return `the character ${t.text}`;
    default:
      return RESERVED_WORDS.has(t.kind) ? `the keyword ${t.text}` : t.text;
  }
}

function lineOf(file: SourceFile, t: Token): string {
  return `line ${file.locate(t.start).line}`;
}

function isKeyword(t: Token): boolean {
  return RESERVED_WORDS.has(t.kind);
}

/** Diagnostics for a reserved word used as a name: recovery skips that word. */
const reservedNameErrors = new WeakSet<Diagnostic>();

export function isReservedNameError(d: Diagnostic): boolean {
  return reservedNameErrors.has(d);
}

function reservedName(t: Token, what: string): Diagnostic {
  if (nextDeclaration.has(t)) return expected(what, t);
  const d = diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `${t.text} is a reserved word, so it cannot be used as ${what}.`,
    `SML reserves ${t.text} for its own syntax. Pick a different name, for example ${t.text}' or my${t.text[0]?.toUpperCase() ?? ''}${t.text.slice(1)}.`,
  );
  reservedNameErrors.add(d);
  return d;
}

export function expected(what: string, found: Token): Diagnostic {
  if (nextDeclaration.has(found)) {
    return diag(
      'PARSE_MISSING_TOKEN',
      at(found),
      `The declaration ends where SML expected ${what}.`,
      `The next declaration starts with ${found.text} on line ${found.line}, so something is missing ` +
        'at the end of this one.' +
        (HINTS[what] ? ` ${HINTS[what]}` : ''),
    );
  }
  return diag(
    found.kind === 'EOF' ? 'PARSE_MISSING_TOKEN' : 'PARSE_UNEXPECTED_TOKEN',
    at(found),
    found.kind === 'EOF'
      ? `The file ends where SML expected ${what}.`
      : `Expected ${what}, but found ${describe(found)}.`,
    found.kind === 'EOF'
      ? 'Something is unfinished. Check the last declaration.'
      : `Something is missing just before this point, or this ${found.text} is out of place.` +
          (HINTS[what] ? ` ${HINTS[what]}` : ''),
  );
}

const HINTS: Record<string, string> = {
  'an expression': 'An expression is a value or a computation, such as 3, x + 1, f x or (a, b).',
  'a pattern':
    'A pattern is what a value is matched against, such as x, _, (a, b), x :: xs or SOME y.',
};

export function expectedName(what: string, found: Token): Diagnostic {
  if (isKeyword(found)) return reservedName(found, what);
  if (found.kind === 'ID' && found.qualifiers.length > 0) {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(found),
      `${found.text} cannot be defined here because it is a qualified name.`,
      `A declaration defines a plain name like ${found.name}; ${found.qualifiers.join('.')}. refers to a structure.`,
    );
  }
  return expected(what, found);
}

export function symbolicModuleName(what: string, t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `${t.text} cannot be ${what}.`,
    "Structure, signature and functor names are made of letters, digits, _ and ', like Seq " +
      `or IntTable. Only values, constructors and types can have symbolic names like ${t.text}.`,
  );
}

export function expectedEquals(context: string, found: Token): Diagnostic {
  if (found.kind === '=>' && (context === 'fun' || context === 'val')) {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(found),
      `In a ${context} declaration, use = here, not =>.`,
      context === 'fun'
        ? 'A fun clause is written f x = body. The arrow => is only for fn and case: fn x => body.'
        : 'A val declaration is written val x = e. The arrow => is only for fn and case.',
    );
  }
  if (isKeyword(found) && found.kind !== 'EOF' && context === 'val') {
    return expected('= after the pattern', found);
  }
  if (context === 'fun' && found.kind === 'ID' && found.symbolic) {
    return expected('= between the arguments and the body', found);
  }
  const what: Record<string, string> = {
    val: '= after the pattern',
    fun: '= between the arguments and the body',
    type: '= after the type name',
    datatype: '= after the type name',
    record: '= after the field name (records are written {name = e})',
    structure: '= after the structure name',
    signature: '= after the signature name',
    functor: '= before the functor body',
    where: '= in the where type constraint',
  };
  return expected(what[context] ?? '=', found);
}

export function expectedArrow(context: 'fn' | 'case' | 'handle', found: Token): Diagnostic {
  if (found.kind === '=') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(found),
      `In ${context === 'fn' ? 'a fn' : context === 'case' ? 'a case' : 'a handle'}, each rule uses =>, not =.`,
      context === 'fn'
        ? 'Write fn x => body. The = sign is for fun and val: fun f x = body.'
        : `Each rule is written pattern => expression, for example ${context === 'case' ? 'case xs of [] => 0 | x :: _ => x' : 'e handle Fail msg => 0'}.`,
    );
  }
  if (found.kind === '|' && context !== 'fn') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(found),
      'Each pattern needs its own => and result.',
      'To give several patterns the same result, write a rule for each, for example ' +
        'case c of Red => 1 | Blue => 1 | Green => 2.',
    );
  }
  return expected(`=> after the pattern of this ${context} rule`, found);
}

/** SML/NJ extensions outside Standard ML that TypeTrace does not handle (yet). */
export function unsupported(what: 'or-pattern', t: Token): Diagnostic {
  void what;
  return diag(
    'PARSE_OTHER',
    at(t),
    'TypeTrace does not support or-patterns (p1 | p2) yet.',
    'SML/NJ accepts (p1 | p2) as an extension to Standard ML. Write a separate rule or clause for each pattern instead.',
  );
}

export function missingKeyword(
  keyword: 'of' | 'then' | 'else' | 'do' | 'in',
  construct: 'case' | 'if' | 'while' | 'let',
  opener: Token,
  found: Token,
  file: SourceFile,
): Diagnostic {
  const shapes = {
    case: 'case e of p1 => e1 | p2 => e2',
    if: 'if condition then e1 else e2',
    while: 'while condition do e',
    let: 'let declarations in expression end',
  };
  let message = `This ${construct} (${lineOf(file, opener)}) is missing its ${keyword}.`;
  let detail = `SML expected ${keyword} here, but found ${describe(found)}. The shape is: ${shapes[construct]}.`;
  if (keyword === 'else') {
    message = `This if (${lineOf(file, opener)}) has no else branch.`;
    detail =
      'In SML every if needs an else, because the whole if is an expression with a value: ' +
      `${shapes.if}. SML found ${describe(found)} where the else should be.`;
  } else if (
    keyword === 'in' &&
    (found.kind === 'structure' || found.kind === 'signature' || found.kind === 'functor')
  ) {
    message = `A ${found.text} cannot be declared inside ${construct}.`;
    detail =
      `Structures, signatures and functors can only be declared at top level or inside struct ... end. ` +
      `Move this ${found.text} out of the ${construct}.`;
  } else if (keyword === 'in' && construct === 'let' && startsExpression(found)) {
    message = 'Only declarations can come between let and in.';
    detail =
      `SML found ${describe(found)}, which starts an expression, where it expected a declaration or in. ` +
      'To evaluate an expression there for its effect, write val _ = expression. ' +
      'The result expressions go between in and end, separated by ;.';
  } else if (keyword === 'in' && found.kind === 'end') {
    detail = `SML found end before any in. The shape is: ${shapes.let}.`;
  } else if (keyword === 'of' && found.kind === '=>') {
    detail = `It looks like the of is missing before the first rule. ${detail}`;
  }
  return diag('PARSE_MISSING_TOKEN', at(found), message, detail);
}

function startsExpression(t: Token): boolean {
  return [
    'ID',
    'int',
    'word',
    'real',
    'string',
    'char',
    '(',
    '[',
    '{',
    '#',
    'op',
    'if',
    'case',
    'fn',
    'raise',
    'while',
  ].includes(t.kind);
}

const CLOSER_NAMES: Record<string, string> = { ')': ')', ']': ']', '}': '}', end: 'end', in: 'in' };

export function missingClose(
  kind: string,
  opener: Token,
  construct: string,
  found: Token,
  file: SourceFile,
): Diagnostic {
  const closer = CLOSER_NAMES[kind] ?? kind;
  if (kind === ')' || kind === ']' || kind === '}') {
    return diag(
      'PARSE_MISSING_TOKEN',
      at(opener),
      `This ${construct} is never closed.`,
      `SML expected ${closer} to close the ${construct} on ${lineOf(file, opener)}, but found ${describe(found)} ` +
        `(${lineOf(file, found)}). Add ${closer} where the group should end, or remove the extra ${construct}.`,
    );
  }
  if (kind === 'in') {
    return diag(
      'PARSE_MISSING_TOKEN',
      at(found),
      `This ${construct} (${lineOf(file, opener)}) is missing its in.`,
      `${construct} is written ${construct} declarations in ${construct === 'local' ? 'declarations' : 'expression'} end. ` +
        `SML found ${describe(found)} where it expected in or another declaration.`,
    );
  }
  return diag(
    'PARSE_MISSING_TOKEN',
    at(found),
    `This ${construct} (${lineOf(file, opener)}) is missing its end.`,
    `Every ${construct} needs a matching end. SML found ${describe(found)} where it expected end` +
      (construct === 'let' ? ' (or ; and another expression).' : '.'),
  );
}

export function semicolonBeforeEnd(semi: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(semi),
    'Remove this ; because no expression follows it.',
    'Inside let ... in ... end and ( ... ), the ; separates expressions that run in sequence, ' +
      'so it must be followed by another expression. Declarations before in do not need ; at all.',
  );
}

export function andRec(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    'rec can only come right after val.',
    'Write val rec f = fn ... and g = fn ...; the rec then applies to every binding joined by and.',
  );
}

export function barBeforeFirst(
  t: Token,
  what: 'clause' | 'constructor' | 'rule',
  context?: string,
): Diagnostic {
  const example =
    what === 'constructor'
      ? 'datatype t = A | B of int'
      : what === 'clause'
        ? 'fun f [] = 0 | f (x :: xs) = 1 + f xs'
        : `${context === 'fn' ? 'fn' : 'case x of'} 0 => "zero" | _ => "other"`;
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `Remove the | before the first ${what}.`,
    `The | goes between ${what}s, not before the first one: ${example}.`,
    'syntax error found at BAR',
  );
}

/** A `|` at the start of a top-level declaration: usually a `;` that ended a fun or case too early. */
export function strayBar(toks: readonly Token[], pos: number): Diagnostic {
  const bar = toks[pos] as Token;
  const prev = toks[pos - 1];
  if (prev && prev.kind === ';') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(prev),
      'This ; ends the declaration too early, so the next | clause belongs to nothing.',
      'A ; ends a whole declaration. Clauses of one fun (or rules of one case) are joined by | ' +
        'with no ; between them. Remove this ;.',
    );
  }
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(bar),
    'This | does not continue anything.',
    'A | separates the clauses of a fun, the rules of a case or fn, or the constructors of a datatype. ' +
      'Check that the line before it belongs to one of those.',
  );
}

export function unexpectedAtTop(t: Token): Diagnostic {
  if (t.kind === ')' || t.kind === ']' || t.kind === '}') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(t),
      `There is no opening ${t.kind === ')' ? '(' : t.kind === ']' ? '[' : '{'} for this ${t.text}.`,
      'Remove it, or add the matching opening bracket where the group should start.',
    );
  }
  if (t.kind === 'end') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(t),
      'This end does not close anything.',
      'Every end closes a let, local, struct, sig or abstype. Remove this end, or check whether ' +
        'something before it was closed too early.',
    );
  }
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `A declaration cannot start with ${t.text}.`,
    `There may be an extra ${t.text} here, or the declaration before it ended too early (for example at a ;).`,
  );
}

/**
 * An expression right after a top-level declaration, with no `;` between
 * (`structure C = F A`, `structure A = ... end print "hi"`). SML/NJ takes an
 * expression at top level only as a phrase of its own.
 */
export function expressionAfterDeclaration(t: Token, prev: TopDec): Diagnostic {
  const d = prev.dec;
  const lastBind = d.kind === 'StructureDec' ? d.bindings[d.bindings.length - 1] : undefined;
  const str = lastBind?.str;
  if (str && (str.kind === 'VarStrExp' || str.kind === 'FunctorAppStrExp') && t.kind === 'ID') {
    const f = str.kind === 'VarStrExp' ? [...str.name.qualifiers, str.name.name].join('.') : null;
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(t),
      f === null
        ? `The structure declaration ends before ${t.text}, so ${t.text} is left over.`
        : `The structure declaration ends at ${f}, so ${t.text} is left over.`,
      f === null
        ? 'A functor takes one argument, in parentheses. A possible fix: remove the extra name, or end the declaration with ; before it.'
        : `A functor's argument goes in parentheses. A likely fix, if ${f} is a functor: ${f} (${t.text}).`,
    );
  }
  return diag(
    'PARSE_MISSING_TOKEN',
    at(t),
    'An expression at top level must start after a ;, not right after a declaration.',
    'A bare expression at top level, like f 3, is its own phrase (val it = f 3). ' +
      'A possible fix: end the declaration before it with ;.',
  );
}

export function afterTopExp(after: Token, toks: readonly Token[], pos: number): Diagnostic {
  const prev = toks[pos - 1];
  if (after.kind === ')' || after.kind === ']' || after.kind === '}') return unexpectedAtTop(after);
  if (after.kind === '|' && prev) return strayBar(toks, pos);
  if (RESERVED_WORDS.has(after.kind)) {
    return diag(
      'PARSE_MISSING_TOKEN',
      { start: after.start, end: after.end },
      `Add ; before this ${after.text}: an expression at top level must end with ;.`,
      'A bare expression at top level, like f 3, is evaluated as val it = f 3. It must be followed by ; ' +
        'before the next declaration.',
    );
  }
  return expected('; or the next declaration', after);
}

export function expectedExpression(t: Token, toks: readonly Token[], pos: number): Diagnostic {
  if (nextDeclaration.has(t)) return expected('an expression', t);
  if (t.kind === 'TYVAR') {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(t),
      `${t.text} is not a value: a quote starts a type variable.`,
      'SML writes a character as #"a" and a string as "abc", both with double quotes.',
    );
  }
  if (t.kind === '=>' || t.kind === '=') {
    return expected('an expression', t);
  }
  if (t.kind === 'end' && toks[pos - 1]?.kind === 'in') {
    return diag(
      'PARSE_MISSING_TOKEN',
      at(t),
      'Add an expression between in and end.',
      'A let ... in ... end is an expression, so it needs a result between in and end: let val x = 1 in x end.',
    );
  }
  if (t.kind === ')' && toks[pos - 1]?.kind === '(') return expected('an expression', t);
  if (t.kind === ')' || t.kind === ']' || t.kind === '}') {
    const prev = toks[pos - 1];
    if (prev && (prev.kind === ',' || prev.kind === ';')) {
      return diag(
        'PARSE_UNEXPECTED_TOKEN',
        at(prev),
        `Remove this ${prev.text}: nothing comes after it.`,
        `A ${prev.text} separates two expressions, so one must follow it before ${t.text}.`,
      );
    }
  }
  if (RESERVED_WORDS.has(t.kind) && t.kind !== 'let' && t.kind !== 'op') {
    if (['val', 'fun', 'type', 'datatype', 'exception', 'local', 'open'].includes(t.kind)) {
      return diag(
        'PARSE_UNEXPECTED_TOKEN',
        at(t),
        `Expected an expression, but found the declaration keyword ${t.text}.`,
        'A declaration cannot appear where a value is needed. Either an expression is missing before it, ' +
          'or declarations inside an expression need let ... in ... end.',
      );
    }
  }
  return expected('an expression', t);
}

export function expectedPattern(t: Token): Diagnostic {
  if (nextDeclaration.has(t)) return expected('a pattern', t);
  if (isKeyword(t) && !['op', '(', '[', '{'].includes(t.kind) && t.kind !== 'EOF') {
    if (['=', '=>', '|', ',', ')', ']', '}', ':', 'as'].includes(t.kind)) {
      return expected('a pattern', t);
    }
    return reservedName(t, 'a name in a pattern');
  }
  if (t.kind === 'TYVAR') return expectedExpression(t, [], 0);
  return expected('a pattern', t);
}

export function expectedType(t: Token): Diagnostic {
  if (isKeyword(t) && t.kind !== 'EOF' && t.text.length > 2) return expected('a type', t);
  return expected('a type (like int, string list or int -> bool)', t);
}

export function flexNotLast(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    'The ... must come last in a record pattern.',
    'Write the fields you need first and end with ..., for example {name, ...}.',
  );
}

export function valSpecEquals(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    'In a signature, val gives a type, not a value.',
    'A signature only says what type each value has, for example val x : int. ' +
      'The value itself is defined in the structure.',
  );
}

export function notASpec(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `A signature cannot contain ${/^[aeiou]/.test(t.text) ? 'an' : 'a'} ${t.text} declaration.`,
    t.kind === 'fun'
      ? 'A signature only lists types, for example val f : int -> int. The function itself is defined in the structure.'
      : 'A signature lists specifications (val, type, eqtype, datatype, exception, structure, include, sharing). ' +
          `Move the ${t.text} declaration into the structure or outside the signature.`,
  );
}

export function tyvarsNeedParens(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    'Put several type variables in parentheses.',
    "Several explicit type variables are written as a tuple: fun ('a, 'b) f x = ... .",
  );
}

export function typeWithConstructors(bar: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(bar),
    'To define a type with constructors, use datatype, not type.',
    'type t = ... only gives a new name to an existing type, like type point = int * int. ' +
      'A new type with alternatives is a datatype: datatype color = Red | Green.',
    'syntax error: replacing TYPE with DATATYPE',
  );
}

export function trailingBar(
  bar: Token,
  what: 'constructor' | 'clause' | 'rule',
  found: Token,
): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(bar),
    `Remove this |: no ${what} follows it.`,
    `The | goes between ${what}s, so another ${what} must come after it, but SML found ${describe(found)}.`,
  );
}

/** A `| f ...= ` clause read as a rule of a case/fn/handle that ran past the end of a clause. */
export function swallowedClause(
  bar: Token,
  construct: Token,
  funName: string,
  file: SourceFile,
): Diagnostic {
  return diag(
    'PARSE_OTHER',
    at(bar),
    `This clause of ${funName} is read as part of the ${construct.text} on ${lineOf(file, construct)}.`,
    `A ${construct.text} extends as far as it can, so the | ${funName} ... clause after it is read as one more ` +
      `${construct.text === 'handle' ? 'handler' : 'rule'} of the ${construct.text}. Put parentheses around the whole ` +
      `${construct.text} expression, for example ${
        construct.text === 'case'
          ? '(case x of ...)'
          : construct.text === 'fn'
            ? '(fn x => ...)'
            : '(e handle ...)'
      }, to end it before the next clause.`,
  );
}

export function expectedLabel(t: Token): Diagnostic {
  return expected('a record field name (a name like age, or a number like 1)', t);
}

export function expectedTyConAfterArgs(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `Expected a type constructor after the type arguments, but found ${describe(t)}.`,
    '(int, string) is only valid in front of a type constructor, as in (int, string) pairTree. ' +
      'For a pair type write int * string.',
  );
}

export function expectedStrExp(t: Token): Diagnostic {
  return expected('a structure (struct ... end, a structure name, or a functor application)', t);
}

export function expectedSigExp(t: Token): Diagnostic {
  return expected('a signature (sig ... end or a signature name)', t);
}

export function nestedModuleDec(t: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `A ${t.text} can only be declared at top level.`,
    `Move this ${t.text} declaration outside of the structure.`,
  );
}

export function opWithoutName(opTok: Token, found: Token): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    { start: opTok.start, end: found.end },
    `op must be followed by a name, but found ${describe(found)}.`,
    'op turns an infix operator into an ordinary function name, for example op + or op ::.',
  );
}

export function operatorWithoutLeft(t: Token, next: Token, atStart: boolean): Diagnostic {
  if (t.text === '-' && (next.kind === 'int' || next.kind === 'real')) {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      { start: t.start, end: next.end },
      `SML writes negative numbers with ~, not -: write ~${next.text}.`,
      'In SML, - always means subtraction and needs a number on both sides. A negative number is written ' +
        `~${next.text}, and ~ x negates x.`,
    );
  }
  if (t.text === '-' && atStart) {
    return diag(
      'PARSE_UNEXPECTED_TOKEN',
      at(t),
      'SML writes negation with ~, not -.',
      'In SML, - always means subtraction and needs a value on both sides. To negate x, write ~x.',
    );
  }
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `${t.text} is an infix operator, so it needs something on its left.`,
    `To pass ${t.text} itself as a function, write op ${t.text}, for example foldr (op ${t.text}) ... .`,
  );
}

export function operatorWithoutRight(op: Token, found: Token): Diagnostic {
  if (
    found.kind === 'fn' ||
    found.kind === 'case' ||
    found.kind === 'if' ||
    found.kind === 'raise' ||
    found.kind === 'while'
  ) {
    return keywordAsOperand(found, true);
  }
  return diag(
    'PARSE_MISSING_TOKEN',
    at(found),
    `The operator ${op.text} is missing its right side.`,
    `${op.text} is an infix operator and needs a value on both sides, but SML found ${describe(found)} after it.`,
  );
}

export function keywordAsOperand(t: Token, afterOperator: boolean): Diagnostic {
  return diag(
    'PARSE_UNEXPECTED_TOKEN',
    at(t),
    `Put parentheses around this ${t.text} expression.`,
    `${t.text === 'if' ? 'An' : 'A'} ${t.text} expression can be ` +
      (afterOperator ? 'the operand of an operator' : 'a function argument') +
      ` only inside parentheses, for example ${(afterOperator ? OPERAND_EXAMPLES : ARGUMENT_EXAMPLES)[t.text] ?? `(${t.text} ...)`}.`,
    `syntax error found at ${t.text.toUpperCase()}`,
  );
}

const OPERAND_EXAMPLES: Record<string, string> = {
  if: '1 + (if b then 2 else 3)',
  case: '1 + (case x of 0 => 1 | _ => 2)',
  fn: 'f o (fn x => x + 1)',
  raise: 'x :: (raise Empty)',
  while: 'print "a" before (while ...)',
};

const ARGUMENT_EXAMPLES: Record<string, string> = {
  if: 'f (if b then 1 else 2)',
  case: 'f (case x of 0 => 1 | _ => 2)',
  fn: 'map (fn x => x + 1) xs',
  raise: 'f (raise Empty)',
  while: 'ignore (while ...)',
};

export function mixedAssoc(a: Token, b: Token): Diagnostic {
  return diag(
    'PARSE_FIXITY',
    { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) },
    `${a.text} and ${b.text} have the same precedence but associate in different directions.`,
    'SML groups them from the left. Add parentheses to make the grouping clear.',
    'mixed left- and right-associative operators of same precedence',
    'warning',
  );
}

export function badPrecedence(t: Token): Diagnostic {
  return diag(
    'PARSE_FIXITY',
    at(t),
    'A fixity precedence must be a number from 0 to 9.',
    `SML found ${t.text}. Higher numbers bind tighter: * is 7, + is 6, :: is 5, = is 4.`,
    'fixity precedence must be between 0 and 9',
  );
}

export function qualifiedFixity(t: Token): Diagnostic {
  return diag(
    'PARSE_FIXITY',
    at(t),
    'Only plain names can be given a fixity.',
    `${t.text} is a qualified name; write the plain name ${t.name}.`,
  );
}

export function asLeftNotVariable(
  p: Pat,
  asTok: Token,
  src: string,
  ext: (p: Pat) => Span,
): Diagnostic {
  const s = ext(p);
  const text = src.slice(s.start, s.end);
  return diag(
    'PARSE_OTHER',
    { start: s.start, end: asTok.end },
    'The left side of as must be a single variable.',
    `as gives a name to a whole pattern: name as pattern. Here the left side is ${text}. ` +
      `Perhaps you meant something like l as ${text.startsWith('(') ? text : `(${text})`}, or add parentheses around the pattern.`,
    'pattern to left of AS must be variable',
  );
}

export function asParenthesized(span: Span, fixed: string): Diagnostic {
  return diag(
    'PARSE_OTHER',
    span,
    'The variable before as cannot be in parentheses.',
    `Write ${fixed} as ..., without the parentheses. ` +
      'SML/NJ does not allow them around the name that as defines.',
    'parentheses illegal around variable in AS pattern',
  );
}

export function tooManyPatternArgs(group: Pat[], src: string, ext: (p: Pat) => Span): Diagnostic {
  const first = group[0] as Pat;
  const s = { start: ext(first).start, end: ext(group[group.length - 1] as Pat).end };
  const head = src.slice(ext(first).start, ext(first).end);
  const args = group.slice(1).map((p) => src.slice(ext(p).start, ext(p).end));
  return diag(
    'PARSE_OTHER',
    s,
    `A constructor in a pattern takes one argument, but ${head} is given ${args.length}.`,
    `If ${head} takes a tuple, write ${head} (${args.join(', ')}). If this is a function's argument list, ` +
      'put each constructor pattern in its own parentheses, for example f (SOME x) y.',
  );
}

export function notAConstructor(head: Pat, src: string, ext: (p: Pat) => Span): Diagnostic {
  const s = ext(head);
  return diag(
    'PARSE_OTHER',
    s,
    `${src.slice(s.start, s.end)} cannot be applied to an argument in a pattern.`,
    'In a pattern, only a constructor name can be applied to an argument, as in SOME x or Node (l, x, r).',
  );
}

export function funNameExpected(found: Token, prev: Token | undefined): Diagnostic {
  if (isKeyword(found) && !['=', '|', ':', '=>'].includes(found.kind) && found.kind !== 'EOF') {
    return reservedName(found, 'a function name');
  }
  if (found.kind === 'TYVAR') return tyvarsNeedParens(found);
  return expected(
    `the function name after ${prev?.kind === 'and' ? 'and' : prev?.kind === '|' ? '|' : 'fun'}`,
    found,
  );
}

export function funNameNotPattern(head: Pat, src: string, ext: (p: Pat) => Span): Diagnostic {
  const s = ext(head);
  return diag(
    'PARSE_OTHER',
    s,
    'A fun clause must start with the name of the function.',
    `fun f x = ... defines f. Here the clause starts with ${src.slice(s.start, s.end)}. ` +
      'To bind a pattern, use val instead: val (a, b) = ... .',
  );
}

export function funNoParams(name: Ident, found: Token): Diagnostic {
  return diag(
    'PARSE_OTHER',
    name.span,
    `The function ${name.name} needs at least one argument.`,
    `fun ${name.name} x = ... takes an argument x. To define a value with no argument, write val ${name.name} = ... ` +
      `(SML found ${describe(found)} right after the name).`,
  );
}

export function funHeadInfix(
  items: readonly ({ pat: Pat } | { op: { tok: Token } })[],
  src: string,
  ext: (p: Pat) => Span,
): Diagnostic {
  const first = items[0];
  const start =
    first && 'pat' in first ? ext(first.pat).start : (first as { op: { tok: Token } }).op.tok.start;
  const lastItem = items[items.length - 1];
  const end =
    lastItem && 'pat' in lastItem
      ? ext(lastItem.pat).end
      : (lastItem as { op: { tok: Token } }).op.tok.end;
  const opItem = items.find((it): it is { op: { tok: Token } } => 'op' in it);
  if (first && 'pat' in first && first.pat.kind === 'VarPat' && opItem) {
    const rest = src.slice(ext((items[1] as { pat: Pat }).pat ?? first.pat).start, end);
    return diag(
      'PARSE_OTHER',
      { start, end },
      `Put parentheses around the pattern after ${first.pat.name.name}.`,
      `The operator ${opItem.op.tok.text} is infix, so this reads as a definition of ${opItem.op.tok.text}. ` +
        `If ${rest} is one argument, write ${first.pat.name.name} (${rest}).`,
    );
  }
  return diag(
    'PARSE_OTHER',
    { start, end },
    'This fun clause has an unexpected infix operator.',
    'A clause is either f p1 p2 ... = e, or x op y = e for an infix operator op. ' +
      'Put parentheses around patterns that contain operators, like f (x :: xs).',
  );
}

export function clauseNameMismatch(name: Ident, first: Ident, file: SourceFile): Diagnostic {
  return diag(
    'PARSE_CLAUSE_NAME_MISMATCH',
    name.span,
    `This clause defines ${name.name}, but the first clause defines ${first.name}.`,
    `All clauses joined by | must define the same function (${first.name}, line ${file.locate(first.span.start).line}). ` +
      `If ${name.name} is a typo, change it to ${first.name}. If it is a separate function, start it with fun ` +
      `(or with and, if the two functions call each other).`,
    'clauses do not all have same function name',
  );
}

export function clauseArity(clauses: readonly FunClause[], file: SourceFile): Diagnostic {
  const first = clauses[0] as FunClause;
  const odd = clauses.find((c) => c.params.length !== first.params.length) as FunClause;
  const n = (k: number) => `${k} argument${k === 1 ? '' : 's'}`;
  return diag(
    'PARSE_OTHER',
    odd.span,
    `This clause of ${odd.name.name} takes ${n(odd.params.length)}, but the first clause takes ${n(first.params.length)}.`,
    `Every clause of a function must take the same number of arguments (first clause: line ${file.locate(first.span.start).line}). ` +
      'Check for a missing or extra argument, or missing parentheses around a pattern like (x :: xs).',
    'clauses do not all have same number of patterns',
  );
}

export function tooDeep(t: Token): Diagnostic {
  return diag(
    'PARSE_OTHER',
    at(t),
    'This code is nested too deeply to analyse.',
    'TypeTrace stops after a few hundred levels of nesting. Split the expression into smaller parts with let.',
  );
}
