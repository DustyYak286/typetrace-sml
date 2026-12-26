/**
 * The fix catalog: edits for the mistakes students make most often.
 * Every fix generated here is only a proposal; the blame search re-checks the
 * edited program and keeps a fix only if the error goes away (`verified`).
 *
 * Each entry has a priority: 2 for a classic mistake whose fix is specific
 * (+ for ^, a curried call to a tupled function, :: for @, x for xs, ...),
 * 1 for a reasonable conversion, 0 for a last resort.
 */
import type { AnyNode, AppExp, Exp, InfixAppExp, NodeId, Pat } from '../contracts/ast.js';
import type { Type } from '../contracts/types.js';
import { isTupleRecord } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import { isCon, isTuple, spine } from './classify.js';
import type { ExplainContext } from './context.js';
import { aType, oneLineCode, ordinal } from './english.js';
import type { Candidate, Location } from './holes.js';
import { isExp } from './holes.js';
import { applyEdits, type TextEditLike } from './recheck.js';

export interface FixCandidate extends Candidate {
  readonly kind: 'fix';
  /** Short description without the preview, e.g. "Turn 5 into a string". */
  readonly action: string;
  readonly priority: 0 | 1 | 2;
  /**
   * A stand-in value of the right type (0 for "three"): it shows that this
   * place decides the conflict, but it is not a fix to offer. The text says
   * why the place is suspect.
   */
  readonly placeholder?: string;
  /**
   * The fix throws away the student's data: it replaces the only use of a
   * parameter with another name (x @ xs -> xs @ xs). Offered only when no
   * other fix works.
   */
  readonly discards?: boolean;
}

const loc = (n: AnyNode): Location => ({ node: n.id, span: n.span });

function fix(
  n: AnyNode,
  newText: string,
  action: string,
  priority: 0 | 1 | 2,
  span = n.span,
): FixCandidate {
  return { kind: 'fix', edits: [{ span, newText }], loc: { node: n.id, span }, action, priority };
}

function fixEdits(
  at: Location,
  edits: TextEditLike[],
  action: string,
  priority: 0 | 1 | 2,
): FixCandidate {
  return { kind: 'fix', edits, loc: at, action, priority };
}

/** Parenthesize unless the text is already atomic. */
export function paren(t: string): string {
  const s = t.trim();
  if (/^[\w'.]+$/.test(s) || /^"([^"\\]|\\.)*"$/.test(s) || /^#"([^"\\]|\\.)*"$/.test(s)) return s;
  if (isWrapped(s, '(', ')') || isWrapped(s, '[', ']')) return s;
  return `(${s})`;
}

function isWrapped(s: string, open: string, close: string): boolean {
  if (!s.startsWith(open) || !s.endsWith(close)) return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      i++;
      while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (depth === 0 && i < s.length - 1) return false;
  }
  return depth === 0;
}

/** The text of an expression as a function argument: wrapped in parentheses if needed. */
function arg(t: string): string {
  return paren(t);
}

const conName = (t: Type | null): string | null =>
  t && t.tag === 'con' && t.con.path.length === 0 ? t.con.name : null;

/**
 * Conversions of the expression `n` from type `from` to type `to`: the value
 * is right but needs converting (Int.toString 5, 2.0, [x], SOME x, !r, ...).
 */
export function conversions(ctx: ExplainContext, n: Exp, from: Type, to: Type): FixCandidate[] {
  const out: FixCandidate[] = [];
  const t = ctx.text(n.id);
  const f = conName(from);
  const g = conName(to);
  const lit = n.kind === 'ConstExp' ? n.value : null;
  const role = argumentRole(ctx, n);

  if (g === 'string') {
    if (f === 'int') {
      out.push(fix(n, `(Int.toString ${arg(t)})`, `Turn ${short(t)} into a string`, 1));
      if (lit?.type === 'int')
        out.push(
          fix(
            n,
            `"${lit.text.replace(/^~/, '-')}"`,
            `${role === 'argument' ? 'Pass' : 'Use'} a string literal`,
            1,
          ),
        );
    }
    if (f === 'real')
      out.push(fix(n, `(Real.toString ${arg(t)})`, `Turn ${short(t)} into a string`, lit ? 0 : 1));
    // A literal wrapped in a conversion is rarely what was meant: low priority.
    if (f === 'bool')
      out.push(
        fix(n, `(Bool.toString ${arg(t)})`, `Turn ${short(t)} into a string`, isLiteral(n) ? 0 : 1),
      );
    if (f === 'char') {
      if (lit?.type === 'char') out.push(fix(n, lit.text.slice(1), 'Use a string literal', 2));
      else out.push(fix(n, `(str ${arg(t)})`, `Turn the char ${short(t)} into a string`, 1));
    }
  }
  if (g === 'char' && f === 'string' && lit?.type === 'string' && /^"([^"\\]|\\.)"$/.test(lit.text))
    out.push(fix(n, `#${lit.text}`, 'Use a char literal', 2));
  if (g === 'real' && f === 'int') {
    if (lit?.type === 'int') out.push(fix(n, `${lit.text}.0`, 'Write it as a real literal', 2));
    else out.push(fix(n, `(real ${arg(t)})`, `Convert ${short(t)} to a real`, 1));
  }
  if (g === 'int' && f === 'real') {
    if (lit?.type === 'real' && /^~?\d+\.0+$/.test(lit.text))
      out.push(fix(n, lit.text.replace(/\.0+$/, ''), 'Write it as an int literal', 2));
    else {
      out.push(
        fix(n, `(trunc ${arg(t)})`, `Convert ${short(t)} to an int (rounding toward zero)`, 0),
      );
      out.push(
        fix(n, `(round ${arg(t)})`, `Convert ${short(t)} to an int (rounding to nearest)`, 0),
      );
    }
  }
  // Int.toString x where x itself was wanted: drop the conversion.
  const undo = n.kind === 'AppExp' && n.fn.kind === 'VarExp' && TO_STRING.has(ctx.text(n.fn.id));
  if (undo && n.kind === 'AppExp' && f === 'string' && sameShape(ctx.finalType(n.arg.id), to))
    out.push(
      fix(
        n,
        paren(ctx.text(n.arg.id)),
        `Use ${short(ctx.text(n.arg.id))} itself, without ${ctx.text(n.fn.id)}`,
        2,
      ),
    );
  if (g === 'int' && f === 'string' && n.kind !== 'ConstExp' && !undo)
    out.push(
      fix(n, `(valOf (Int.fromString ${arg(t)}))`, `Read an int from the string ${short(t)}`, 0),
    );
  if (g === 'int' && f === 'string' && lit?.type === 'string' && /^"~?\d+"$/.test(lit.text))
    out.push(
      fix(n, lit.text.slice(1, -1).replace(/^-/, '~'), 'Write the number without quotes', 2),
    );
  if (g === 'int' && f === 'char')
    out.push(fix(n, `(ord ${arg(t)})`, `Use the character code of ${short(t)}`, 0));
  // An int where a bool is wanted (x mod 2 as a test): compare it with 0.
  if (g === 'bool' && f === 'int' && !isLiteral(n)) {
    const cmp = (op: string) => inOperand(ctx, n, `${t} ${op} 0`);
    out.push(fix(n, cmp('='), `Compare ${short(t)} with 0`, 1));
    out.push(fix(n, cmp('<>'), `Compare ${short(t)} with 0`, 1));
  }
  // A string where a list of characters is wanted, and back.
  if (f === 'string' && isCharList(to))
    out.push(
      fix(
        n,
        inOperand(ctx, n, `explode ${arg(t)}`, true),
        `Turn ${short(t)} into a list of characters with explode`,
        1,
      ),
    );
  if (g === 'string' && isCharList(from))
    out.push(
      fix(
        n,
        inOperand(ctx, n, `implode ${arg(t)}`, true),
        `Turn the characters ${short(t)} into a string with implode`,
        1,
      ),
    );

  // Lists and options around a value.
  // Not a function: hd tl wants tl's result, not a list holding the function tl.
  if (
    to.tag === 'con' &&
    g === 'list' &&
    from.tag !== 'arrow' &&
    sameShape(to.args[0] ?? null, from)
  ) {
    out.push(fix(n, `[${t}]`, `Put ${short(t)} in a list`, 2));
  }
  if (
    from.tag === 'con' &&
    f === 'list' &&
    n.kind === 'ListExp' &&
    n.elems.length === 1 &&
    sameShape(from.args[0] ?? null, to)
  )
    out.push(fix(n, ctx.text(n.elems[0]!.id), `Use the element itself, not a one-element list`, 1));
  if (to.tag === 'con' && g === 'option' && sameShape(to.args[0] ?? null, from))
    out.push(fix(n, `(SOME ${arg(t)})`, `Wrap ${short(t)} in SOME`, 1));
  // SOME x where x itself was wanted: drop the SOME.
  const some =
    n.kind === 'AppExp' &&
    n.fn.kind === 'VarExp' &&
    n.fn.name.name === 'SOME' &&
    n.fn.name.qualifiers.length === 0 &&
    ctx.definitionOf(n.fn).kind === 'basis';
  if (
    some &&
    n.kind === 'AppExp' &&
    f === 'option' &&
    sameShape(from.tag === 'con' ? (from.args[0] ?? null) : null, to)
  )
    out.push(
      fix(
        n,
        inOperand(ctx, n, ctx.text(n.arg.id), true),
        `Use ${short(ctx.text(n.arg.id))} itself, without SOME`,
        2,
      ),
    );
  // (valOf NONE always raises Option, and valOf (SOME x) is x: never a fix.)
  if (
    from.tag === 'con' &&
    f === 'option' &&
    sameShape(from.args[0] ?? null, to) &&
    !(n.kind === 'VarExp' && n.name.name === 'NONE') &&
    !some
  )
    out.push(fix(n, `(valOf ${arg(t)})`, `Take the value out of the option ${short(t)}`, 0));
  if (from.tag === 'con' && f === 'ref' && sameShape(from.args[0] ?? null, to))
    out.push(fix(n, `(!${arg(t)})`, `Read the ref cell: !${short(t)}`, 2));

  // Tuples and lists of the same length.
  if (
    n.kind === 'ListExp' &&
    isTuple(to) &&
    to.tag === 'record' &&
    to.fields.length === n.elems.length
  )
    out.push(
      fix(n, `(${n.elems.map((e) => ctx.text(e.id)).join(', ')})`, 'Use a tuple, not a list', 2),
    );
  // A tuple with one component too many: drop one.
  if (
    n.kind === 'TupleExp' &&
    to.tag === 'record' &&
    isTuple(to) &&
    to.fields.length === n.elems.length - 1 &&
    to.fields.length >= 2
  )
    // The last one first: an extra component is most often at the end.
    [...n.elems].reverse().forEach((e, k) => {
      const i = n.elems.length - 1 - k;
      const rest = n.elems.filter((_, j) => j !== i).map((x) => ctx.text(x.id));
      out.push(
        fix(
          n,
          `(${rest.join(', ')})`,
          `Drop the ${ordinal(i + 1)} component ${short(ctx.text(e.id))}`,
          1,
        ),
      );
    });
  if (n.kind === 'TupleExp' && g === 'list' && n.elems.length >= 2)
    out.push(
      fix(n, `[${n.elems.map((e) => ctx.text(e.id)).join(', ')}]`, 'Use a list, not a tuple', 1),
    );

  // A quoted literal: "1" for 1, "false" for false.
  if (lit?.type === 'string') {
    const inner = lit.text.slice(1, -1);
    const unq =
      (g === 'int' && /^~?\d+$/.test(inner)) ||
      (g === 'real' && /^~?\d+\.\d+$/.test(inner)) ||
      (g === 'bool' && /^(true|false)$/.test(inner));
    if (unq && !out.some((x) => x.edits[0]?.newText === inner))
      out.push(fix(n, inner, 'Write the value without quotes', 2));
    // A word for the value: "zero" for 0, "no" for false.
    const word = inner.trim().toLowerCase();
    const v =
      g === 'int' && word in NUMBER_WORDS
        ? String(NUMBER_WORDS[word])
        : g === 'bool' && word in BOOL_WORDS
          ? BOOL_WORDS[word]!
          : null;
    if (v !== null && !out.some((x) => x.edits[0]?.newText === v))
      out.push(fix(n, v, `Use ${v} (${aType(to)}) instead of ${lit.text}`, 1));
  }

  // A literal (or empty value) of the wrong kind: replace it by the simplest value of the right type.
  if (isLiteral(n) && out.length === 0) {
    const v = simplestValue(to);
    if (v !== null && v !== t && !out.some((x) => x.edits[0]?.newText === v))
      out.push({
        ...fix(n, v, `Use ${v}, ${aType(to)}`, 1),
        placeholder: `If the rest of the code is right, ${short(t)} should be ${aType(to)}, not ${aType(from)}.`,
      });
  }
  return out;
}

/** A list of characters. */
function isCharList(t: Type): boolean {
  return t.tag === 'con' && t.con.name === 'list' && isCon(t.args[0] ?? null, 'char');
}

/**
 * The text of a replacement for `n`, in parentheses where its place needs them: as a
 * function or argument, or (unless it is an application) as an operand.
 */
function inOperand(ctx: ExplainContext, n: AnyNode, text: string, application = false): string {
  const p = ctx.parent(n.id);
  if (p?.kind === 'AppExp') return `(${text})`;
  if (p?.kind === 'InfixAppExp' && !application) return `(${text})`;
  return text;
}

const TO_STRING = new Set([
  'Int.toString',
  'Real.toString',
  'Bool.toString',
  'Char.toString',
  'Word.toString',
  'str',
]);

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const BOOL_WORDS: Readonly<Record<string, string>> = {
  true: 'true',
  yes: 'true',
  false: 'false',
  no: 'false',
};

/** A literal or a constant value written directly: 5, "a", [], nil, NONE, true, (). */
function isLiteral(n: Exp): boolean {
  return (
    n.kind === 'ConstExp' ||
    (n.kind === 'ListExp' && n.elems.length === 0) ||
    (n.kind === 'VarExp' && ['nil', 'NONE', 'true', 'false'].includes(n.name.name)) ||
    (n.kind === 'TupleExp' && n.elems.length === 0)
  );
}

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

/**
 * Patterns students get wrong: a tuple where a cons was meant (`(x, xs)` for
 * `x :: xs`), a list pattern for a cons, a missing constructor
 * (`(l, x, r)` for `Node (l, x, r)`).
 */
export function patternFixes(ctx: ExplainContext, p: Pat): FixCandidate[] {
  const out: FixCandidate[] = [];
  const t = (q: Pat) => ctx.text(q.id);
  if (p.kind === 'TuplePat' && p.elems.length === 2) {
    const [a, b] = p.elems as [Pat, Pat];
    out.push(fix(p, `(${t(a)} :: ${t(b)})`, `Match a list with ${t(a)} :: ${t(b)}, not a pair`, 2));
  }
  if (p.kind === 'ListPat' && p.elems.length === 2) {
    const [a, b] = p.elems as [Pat, Pat];
    out.push(
      fix(
        p,
        `(${t(a)} :: ${t(b)})`,
        `Use ${t(a)} :: ${t(b)} to split a list into head and tail`,
        1,
      ),
    );
  }
  if (p.kind === 'InfixConPat' && p.op.name === '::')
    out.push(fix(p, `(${t(p.left)}, ${t(p.right)})`, 'Match a pair, not a list', 1));
  if (p.kind === 'TuplePat') {
    // Constructors of the program's datatypes whose argument is a tuple of this size.
    for (const n of ctx.nodes.values()) {
      if (
        n.kind !== 'ConBind' ||
        n.arg?.kind !== 'TupleTyExp' ||
        n.arg.elems.length !== p.elems.length
      )
        continue;
      out.push(fix(p, `(${n.name.name} ${t(p)})`, `Add the constructor ${n.name.name}`, 2));
    }
  }
  return out;
}

function short(t: string): string {
  const s = oneLineCode(t);
  return s.length <= 24 ? s : `${s.slice(0, 21)}...`;
}

function sameShape(a: Type | null, b: Type | null): boolean {
  if (!a || !b) return false;
  if (a.tag === 'var' || b.tag === 'var') return true;
  if (a.tag !== b.tag) return false;
  if (a.tag === 'con' && b.tag === 'con')
    return a.con.stamp === b.con.stamp && a.args.every((x, i) => sameShape(x, b.args[i] ?? null));
  if (a.tag === 'arrow' && b.tag === 'arrow')
    return sameShape(a.from, b.from) && sameShape(a.to, b.to);
  if (a.tag === 'record' && b.tag === 'record')
    return (
      a.fields.length === b.fields.length &&
      a.fields.every(
        (f, i) => f.label === b.fields[i]?.label && sameShape(f.type, b.fields[i]!.type),
      )
    );
  return a.tag === 'rigid' && b.tag === 'rigid' && a.id === b.id;
}

function simplestValue(t: Type): string | null {
  switch (conName(t)) {
    case 'int':
      return '0';
    case 'real':
      return '0.0';
    case 'string':
      return '""';
    case 'bool':
      return 'false';
    case 'list':
      return '[]';
    case 'option':
      return 'NONE';
    default:
      return t.tag === 'record' && t.fields.length === 0 ? '()' : null;
  }
}

function argumentRole(ctx: ExplainContext, n: AnyNode): 'argument' | 'other' {
  const p = ctx.parent(n.id);
  return p?.kind === 'AppExp' && p.arg.id === n.id ? 'argument' : 'other';
}

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

/** Swaps for an infix expression whose operator is likely the wrong one. */
export function operatorFixes(ctx: ExplainContext, e: InfixAppExp): FixCandidate[] {
  const out: FixCandidate[] = [];
  const L = ctx.text(e.left.id);
  const R = ctx.text(e.right.id);
  const op = e.op.name;
  const lt = ctx.finalType(e.left.id);
  const rt = ctx.finalType(e.right.id);
  const opOnly = (newOp: string, action: string, priority: 0 | 1 | 2) =>
    fixEdits(loc(e.op), [{ span: e.op.span, newText: newOp }], action, priority);
  const whole = (text: string, action: string, priority: 0 | 1 | 2) =>
    fix(e, text, action, priority);
  // The program's own +, @, ... is not the Basis's: no swap is the likely fix.
  if (!ctx.isBasis(e.op)) return out;

  switch (op) {
    case '+':
      out.push(opOnly('^', 'Join strings with ^, not +', 2));
      // x + 1 + f xs for x + 1 :: f xs: a list built with +.
      if (e.right.kind === 'AppExp')
        out.push(opOnly('::', `Put ${short(L)} in front of the list with ::, not +`, 1));
      break;
    case '^':
      out.push(opOnly('@', 'Append lists with @, not ^', 1));
      out.push(opOnly('+', 'Add numbers with +, not ^', 0));
      break;
    case '@':
      out.push(whole(`${L} @ [${R}]`, `Put ${short(R)} in a list before appending`, 2));
      out.push(opOnly('::', `Use :: to put ${short(L)} in front`, 2));
      out.push(opOnly('^', 'Join strings with ^, not @', 1));
      break;
    case '::':
      out.push(whole(`${L} @ [${R}]`, `Add ${short(R)} at the end with @`, 2));
      out.push(opOnly('@', 'Append two lists with @, not ::', 2));
      // acc :: x for x :: acc: the element goes on the left.
      out.push(whole(`${R} :: ${L}`, 'Swap the operands of ::, element first', 2));
      if (isCon(lt, 'int') || isCon(lt, 'real'))
        out.push(opOnly('+', 'Add numbers with +, not ::', 1));
      if (e.left.kind === 'ListExp' && e.left.elems.length === 1)
        out.push(
          whole(
            `${ctx.text(e.left.elems[0]!.id)} :: ${R}`,
            'Put the element itself in front, not a one-element list',
            2,
          ),
        );
      break;
    case '/':
      out.push(opOnly('div', 'Divide ints with div, not /', 2));
      break;
    case 'div':
      out.push(opOnly('/', 'Divide reals with /, not div', 2));
      break;
    case '=':
      if (isCon(lt, 'real') || isCon(rt, 'real'))
        out.push(whole(`Real.== (${L}, ${R})`, 'Compare reals with Real.==', 2));
      if (isCon(lt, 'ref')) out.push(opOnly(':=', 'Assign to a ref with :=, not =', 2));
      break;
    case '<>':
      if (isCon(lt, 'real') || isCon(rt, 'real'))
        out.push(whole(`not (Real.== (${L}, ${R}))`, 'Compare reals with Real.==', 2));
      break;
    case '-':
      // `f -1` parses as `f - 1`: SML writes negative numbers with ~.
      if (lt?.tag === 'arrow' || e.left.kind === 'VarExp' || e.left.kind === 'AppExp')
        out.push(whole(`${L} ~${paren(R)}`, 'Write the negative number with ~', 2));
      break;
    default:
      break;
  }
  // `f a + b` meant as `f (a + b)`: missing parentheses around an argument.
  if (e.left.kind === 'AppExp' && op !== '::' && op !== '@') {
    const { head, args } = spine(e.left);
    if (args.length >= 1) {
      const last = args[args.length - 1]!;
      const before =
        ctx.text(head.id) +
        args
          .slice(0, -1)
          .map((a) => ` ${paren(ctx.text(a.id))}`)
          .join('');
      out.push(whole(`${before} (${ctx.text(last.id)} ${op} ${R})`, 'Add parentheses', 2));
    }
  }
  if ((op === '::' || op === '@') && e.left.kind === 'AppExp') {
    const { head, args } = spine(e.left);
    if (args.length >= 1) {
      const last = args[args.length - 1]!;
      const before =
        ctx.text(head.id) +
        args
          .slice(0, -1)
          .map((a) => ` ${paren(ctx.text(a.id))}`)
          .join('');
      out.push(whole(`${before} (${ctx.text(last.id)} ${op} ${R})`, 'Add parentheses', 1));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

/** Names students mix up, with what to try instead. */
const CONFUSIONS: Readonly<Record<string, readonly string[]>> = {
  size: ['length'],
  'String.size': ['length'],
  length: ['size'],
  'List.length': ['size'],
  'Int.toString': ['Real.toString', 'Bool.toString'],
  'Real.toString': ['Int.toString'],
  hd: ['tl'],
  tl: ['hd'],
  map: ['app', 'List.filter'],
  app: ['map'],
  explode: ['implode'],
  implode: ['explode', 'concat'],
  concat: ['implode', 'String.concatWith " "'],
  ord: ['chr'],
  chr: ['ord'],
  real: ['round', 'trunc'],
  floor: ['real'],
  round: ['real'],
  trunc: ['real'],
  foldl: ['foldr'],
  foldr: ['foldl'],
  'Int.fromString': ['Int.toString'],
  // Not print -> Int.toString: print 5 means to print, and Int.toString 5 prints nothing
  // (the fix is print (Int.toString 5), which the argument's own fixes offer).
};

/** Fixes for an application: curried vs tupled, argument order, grouping, mixed-up names. */
export function applicationFixes(ctx: ExplainContext, app: AppExp): FixCandidate[] {
  const out: FixCandidate[] = [];
  // The whole curried chain this application belongs to.
  let top: AppExp = app;
  for (;;) {
    const p = ctx.parent(top.id);
    if (p?.kind === 'AppExp' && p.fn.id === top.id) top = p;
    else break;
  }
  const { head, args } = spine(top);
  const headText = ctx.text(head.id);
  const argTexts = args.map((a) => ctx.text(a.id));
  const argAtoms = argTexts.map(paren);

  // f a b  ->  f (a, b)
  if (args.length >= 2)
    out.push(
      fix(top, `${headText} (${argTexts.join(', ')})`, `Pass the arguments as one tuple`, 2),
    );
  // f (a, b)  ->  f a b
  for (const a of args) {
    if (a.kind === 'TupleExp' && a.elems.length >= 2) {
      const parts = a.elems.map((x) => paren(ctx.text(x.id)));
      const others = args.map((y) => (y.id === a.id ? parts.join(' ') : paren(ctx.text(y.id))));
      out.push(
        fix(
          top,
          `${headText} ${others.join(' ')}`,
          'Pass the arguments one at a time (curried)',
          2,
        ),
      );
      // (a, b) -> (b, a)
      if (a.elems.length === 2) {
        const [x, y] = a.elems as [Exp, Exp];
        out.push(fix(a, `(${ctx.text(y.id)}, ${ctx.text(x.id)})`, 'Swap the two arguments', 1));
      }
    }
  }
  // f a b -> f b a (adjacent swaps). A function followed by its argument (hd tl xs) is
  // more likely f (g x), so swapping them is only a weaker guess.
  for (let i = 0; i + 1 < args.length; i++) {
    const a = args[i]!;
    const b = args[i + 1]!;
    const fnFirst =
      (a.kind === 'VarExp' || a.kind === 'SelectorExp') &&
      ctx.finalType(a.id)?.tag === 'arrow' &&
      ctx.finalType(b.id)?.tag !== 'arrow';
    out.push(
      fixEdits(
        { node: top.id, span: { start: a.span.start, end: b.span.end } },
        [
          { span: a.span, newText: paren(ctx.text(b.id)) },
          { span: b.span, newText: paren(ctx.text(a.id)) },
        ],
        `Swap the arguments ${short(ctx.text(a.id))} and ${short(ctx.text(b.id))}`,
        fnFirst ? 1 : 2,
      ),
    );
  }
  // f g x  ->  f (g x): a function passed where its result was meant.
  for (let i = 0; i + 1 < args.length; i++) {
    const g = args[i]!;
    if (g.kind !== 'VarExp' && g.kind !== 'SelectorExp') continue;
    const before = [headText, ...argAtoms.slice(0, i)].join(' ');
    const inner = argAtoms.slice(i).join(' ');
    out.push(fix(top, `${before} (${inner})`, 'Add parentheses', 2));
    break;
  }
  // 2 x for 2 * x: a number is not a function.
  const headType = ctx.finalType(head.id);
  if (args.length === 1 && (isCon(headType, 'int') || isCon(headType, 'real')))
    out.push(fix(top, `${headText} * ${argAtoms[0]}`, 'Multiply with *', 2));
  // NotFound k for NotFound: a constructor (or exception) that takes no argument.
  if (
    head.kind === 'VarExp' &&
    args.length >= 1 &&
    ctx.isConstructorName(head.name.name) &&
    headType !== null &&
    headType.tag !== 'arrow'
  )
    out.push(
      fix(
        top,
        headText,
        `Drop ${short(argTexts[0]!)}, since ${short(headText)} takes no argument`,
        2,
      ),
    );
  // Mixed-up library functions.
  if (head.kind === 'VarExp') {
    const name = [...head.name.qualifiers, head.name.name].join('.');
    for (const alt of CONFUSIONS[name] ?? [])
      out.push(fix(head, alt, `Use ${alt} instead of ${name}`, 1));
  }
  // A recursive call missing arguments the clause passes along unchanged.
  out.push(...missingArgumentFixes(ctx, top, head, args));
  return out;
}

function missingArgumentFixes(
  ctx: ExplainContext,
  top: AppExp,
  head: Exp,
  args: readonly Exp[],
): FixCandidate[] {
  if (head.kind !== 'VarExp') return [];
  let clause = null;
  for (const a of ctx.ancestors(top.id))
    if (a.kind === 'FunClause') {
      clause = a;
      break;
    }
  if (!clause || clause.name.name !== head.name.name || clause.params.length <= args.length)
    return [];
  const out: FixCandidate[] = [];
  const names = clause.params.map((p) =>
    p.kind === 'VarPat' && !ctx.isConstructorName(p.name.name) ? p.name.name : null,
  );
  // Try inserting each missing simple parameter at its own position.
  for (let i = 0; i < clause.params.length; i++) {
    const nm = names[i];
    if (!nm) continue;
    const texts = args.map((a) => paren(ctx.text(a.id)));
    if (i > texts.length) continue;
    texts.splice(i, 0, nm);
    out.push(
      fix(
        top,
        `${ctx.text(head.id)} ${texts.join(' ')}`,
        `Pass ${nm} along in the recursive call`,
        2,
      ),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------

/** `x` used where `xs` was meant (or the other way round). */
/**
 * A fn passed to a function that wants the other argument style: foldl and
 * foldr give their function one pair, so `fn x => fn acc => e` must be
 * `fn (x, acc) => e`; a curried higher-order function wants the reverse.
 * Looks at the fns around `n`, innermost first.
 */
export function fnArgumentFixes(ctx: ExplainContext, n: AnyNode): FixCandidate[] {
  const out: FixCandidate[] = [];
  for (const a of [n, ...ctx.ancestors(n.id)]) {
    if (a.kind !== 'FnExp' || a.rules.length !== 1) continue;
    const p = ctx.parent(a.id);
    if (p?.kind !== 'AppExp' || p.arg.id !== a.id) continue;
    const rule = a.rules[0]!;
    const inner = rule.exp;
    // fn x => fn acc => e  ->  fn (x, acc) => e
    if (inner.kind === 'FnExp' && inner.rules.length === 1) {
      const x = ctx.text(rule.pat.id);
      const y = ctx.text(inner.rules[0]!.pat.id);
      out.push(
        fix(
          a,
          `fn (${x}, ${y}) => ${ctx.text(inner.rules[0]!.exp.id)}`,
          'Take both arguments as one pair',
          2,
        ),
      );
    }
    // fn (x, acc) => e  ->  fn x => fn acc => e
    if (rule.pat.kind === 'TuplePat' && rule.pat.elems.length === 2) {
      const [x, y] = rule.pat.elems.map((q) => ctx.text(q.id)) as [string, string];
      out.push(
        fix(
          a,
          `fn ${x} => fn ${y} => ${ctx.text(inner.id)}`,
          'Take the arguments one at a time',
          1,
        ),
      );
    }
  }
  return out;
}

export function variableFixes(ctx: ExplainContext, v: Exp & { kind: 'VarExp' }): FixCandidate[] {
  const out: FixCandidate[] = [];
  // A library function students mix up, passed as a value (map Int.toString [1.5]).
  const full = [...v.name.qualifiers, v.name.name].join('.');
  const p = ctx.parent(v.id);
  const called = p?.kind === 'AppExp' && p.fn.id === v.id;
  if (!called && ctx.definitionOf(v).kind === 'basis')
    for (const alt of CONFUSIONS[full] ?? [])
      out.push(fix(v, alt, `Use ${alt} instead of ${full}`, 1));
  if (v.name.qualifiers.length > 0) return out;
  const name = v.name.name;
  const discards = onlyUseOfParameter(ctx, v);
  for (const other of visibleVariables(ctx, v.id)) {
    if (other === name || !similar(name, other)) continue;
    const f = fix(v, other, `Use ${other} instead of ${name}`, 2);
    out.push(discards ? { ...f, discards } : f);
  }
  return out;
}

/**
 * Whether `v` is the only use of a whole parameter of a function (fun f (x : int) xs,
 * fn x => ...): replacing it would throw that argument away. A name taken out of a
 * pattern (the x of x :: xs) is often left unused, so it does not count.
 */
function onlyUseOfParameter(ctx: ExplainContext, v: Exp & { kind: 'VarExp' }): boolean {
  const def = ctx.definitionOf(v);
  if (def.kind !== 'pat') return false;
  let p: AnyNode = def.pat;
  for (let up = ctx.parent(p.id); up?.kind === 'AnnotPat'; up = ctx.parent(p.id)) p = up;
  const holder = ctx.parent(p.id);
  const whole =
    (holder?.kind === 'FunClause' && holder.params.some((q) => q.id === p.id)) ||
    (holder?.kind === 'MatchRule' &&
      holder.pat.id === p.id &&
      ctx.parent(holder.id)?.kind === 'FnExp');
  if (!whole) return false;
  let uses = 0;
  forEachNode(holder, (n) => {
    if (n.kind === 'VarExp' && n.name.qualifiers.length === 0 && n.name.name === v.name.name) {
      const d = ctx.definitionOf(n);
      if (d.kind === 'pat' && d.pat.id === def.pat.id) uses++;
    }
  });
  return uses === 1;
}

function similar(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) return false;
  if (b.startsWith(a) || a.startsWith(b)) return Math.abs(a.length - b.length) <= 2;
  if (a.replace(/'/g, '') === b.replace(/'/g, '')) return true;
  return editDistance(a, b) === 1 && Math.min(a.length, b.length) >= 3;
}

function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array<number>(b.length).fill(0),
  ]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return d[a.length]![b.length]!;
}

/** Variables bound by patterns of the clauses, rules and lets enclosing a node. */
function visibleVariables(ctx: ExplainContext, id: NodeId): string[] {
  const out = new Set<string>();
  const addPat = (p: Pat) => ctx.patternVariables(p).forEach((x) => out.add(x.name));
  for (const a of ctx.ancestors(id)) {
    if (a.kind === 'FunClause') a.params.forEach(addPat);
    if (a.kind === 'MatchRule') addPat(a.pat);
    if (a.kind === 'LetExp')
      for (const d of a.decs) {
        if (d.kind === 'ValDec') d.bindings.forEach((b) => addPat(b.pat));
        if (d.kind === 'FunDec') d.bindings.forEach((b) => out.add(b.name.name));
      }
    if (a.kind === 'FunDec') a.bindings.forEach((b) => out.add(b.name.name));
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------

/** Change a written type to the one the code has (low priority: annotations are trusted). */
export function annotationFixes(
  ctx: ExplainContext,
  tyNode: AnyNode,
  actual: Type,
  printed: string,
): FixCandidate[] {
  void ctx;
  if (actual.tag === 'var' || /'/.test(printed)) return [];
  return [fix(tyNode, printed, `Change the written type to ${printed}`, 0)];
}

/** A preview of the code after a fix, for titles: the smallest application or infix around it. */
export function preview(ctx: ExplainContext, f: Candidate): string {
  const node = ctx.node(f.loc.node);
  if (!node) return '';
  let ctxNode: AnyNode = node;
  const p = ctx.parent(node.id);
  if (
    p &&
    isExp(p) &&
    (p.kind === 'AppExp' || p.kind === 'InfixAppExp') &&
    p.span.end - p.span.start <= 60
  )
    ctxNode = p;
  if (!(f.loc.span.start >= ctxNode.span.start && f.loc.span.end <= ctxNode.span.end))
    ctxNode = node;
  const base = ctx.text(ctxNode.id);
  const shifted = f.edits.map((e) => ({
    span: { start: e.span.start - ctxNode.span.start, end: e.span.end - ctxNode.span.start },
    newText: e.newText,
  }));
  if (shifted.some((e) => e.span.start < 0 || e.span.end > base.length))
    return f.edits.map((e) => e.newText).join(' ');
  return oneLineCode(applyEdits(base, shifted));
}

export function collectInfix(ctx: ExplainContext, root: AnyNode): InfixAppExp[] {
  const out: InfixAppExp[] = [];
  forEachNode(root, (n) => {
    if (n.kind === 'InfixAppExp') out.push(n);
  });
  void ctx;
  return out;
}

export { isTupleRecord };
