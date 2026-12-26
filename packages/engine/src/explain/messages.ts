/**
 * Message templates: a one-line headline and a longer explanation for every
 * type-error code. The headline states the conflict exactly; guesses about
 * the cause belong to suspects and fixes, never to the headline.
 *
 * Headlines name code at the level of the typing rule (the argument, an
 * operand, an arm, an element: see slot.ts) with whole types; when the two
 * whole types differ only inside, the explanation says where.
 *
 * Code is never capitalized: a sentence that starts with code keeps the
 * code's own spelling ("x has type int.").
 */
import type { AnyNode, AppExp, Pat } from '../contracts/ast.js';
import type { Constraint, RawClash } from '../contracts/constraints.js';
import type { DiagnosticCode, FixSuggestion } from '../contracts/diagnostics.js';
import { typeEquals, type OverloadClass, type Type } from '../contracts/types.js';
import type { TypeNamer } from '../types/print.js';
import { isCon, isTuple, overloadedOperator, spine } from './classify.js';
import type { ExplainContext } from './context.js';
import { aType, basisFact, excerpt, ordinal, show, typePlural } from './english.js';
import { operatorFactAt, subject, type EvidenceBuilder, type SideEvidence } from './evidence.js';
import { resultAnnotation, siteOf } from './sites.js';
import { slotOf, type Slot } from './slot.js';

export interface MessageInput {
  readonly ctx: ExplainContext;
  readonly namer: TypeNamer;
  readonly evidence: EvidenceBuilder;
  readonly code: DiagnosticCode;
  readonly clash: RawClash;
  readonly constraint: Constraint | undefined;
  readonly expected: SideEvidence | null;
  readonly actual: SideEvidence | null;
  readonly app: AppExp | null;
  /** The verified fixes blame found, if it ran. */
  readonly fixes?: readonly FixSuggestion[];
}

export interface Message {
  readonly message: string;
  readonly detail: string;
}

const CLASS_DESC: Readonly<Record<OverloadClass, string>> = {
  num: 'numbers (int, real or word)',
  realint: 'numbers (int or real)',
  wordint: 'int or word',
  numtxt: 'numbers, chars and strings',
};

/** Text of a node for a sentence, cut when long. */
function code(ctx: ExplainContext, n: AnyNode | null | undefined, max = 30): string {
  return n ? excerpt(ctx.text(n.id), max) : 'this';
}

export function renderMessage(m: MessageInput): Message {
  const base = render(m);
  const note = dummyNote(m, base.detail);
  return note ? { message: base.message, detail: `${base.detail} ${note}`.trim() } : base;
}

function render(m: MessageInput): Message {
  const { ctx, namer, clash, expected: E, actual: A } = m;
  const node = m.constraint ? ctx.node(m.constraint.prov.node) : undefined;
  const reason = m.constraint?.prov.reason;

  switch (m.code) {
    case 'ARG_MISMATCH':
    case 'INT_REAL_MIX':
    case 'CONS_VS_APPEND':
    case 'STRING_CONCAT_PLUS':
      if (m.code === 'STRING_CONCAT_PLUS' && clash.kind === 'not-in-overload-class')
        return plusOnStrings(m, overloadedOperator(ctx, clash, m.constraint)?.node ?? node);
      if (node?.kind === 'InfixAppExp' && reason === 'infix-operands' && E && A)
        return infixMessage(m, node.op.name, E, A);
      if (m.app && E && A) return appMessage(m, m.app, E, A);
      if (E && A) {
        const r = byReason(m, E, A);
        if (r) return r;
      }
      break;
    case 'CURRIED_VS_TUPLED':
      if (m.app) return curriedMessage(m, m.app);
      break;
    case 'TOO_MANY_ARGS':
    case 'NOT_A_FUNCTION':
      if (m.app) return notFunctionMessage(m, m.app);
      break;
    case 'CLAUSE_RESULT_MISMATCH':
      if (E && A) return clauseResultMessage(m, E, A);
      break;
    case 'CLAUSE_PARAM_MISMATCH':
      if (E && A) {
        const f = enclosingFunName(ctx, A.site.node);
        return {
          message: `The clauses of ${f ?? 'this function'} take different types of argument: ${show(E.type, namer)} and ${show(A.type, namer)}`,
          detail:
            `Every clause of a function must take the same argument types (rule 6). ` +
            `The pattern ${code(ctx, E.site.node)} (line ${ctx.line(E.site.node.id)}) is ${aType(E.type, namer)}, ` +
            `but ${code(ctx, A.site.node)} is ${aType(A.type, namer)}.`,
        };
      }
      break;
    case 'BRANCH_MISMATCH':
      if (E && A) return branchMessage(m, E, A);
      break;
    case 'CASE_PATTERN_MISMATCH':
      if (E && A) return patternMessage(m, E, A);
      break;
    case 'IF_CONDITION_NOT_BOOL':
      if (A) {
        const s = slotOf(ctx, m.constraint, E, A);
        const n = s?.node ?? A.site.node;
        const t = s?.actual ?? A.type;
        return {
          message: `The condition of an if must be a bool, but ${code(ctx, n)} is ${aType(t, namer)}`,
          detail: `if chooses a branch with a bool. ${code(ctx, n)} has type ${show(t, namer)}${why(m, A, n)}.`,
        };
      }
      break;
    case 'LIST_ELEMS_MISMATCH':
      if (E && A) {
        const s = slotOf(ctx, m.constraint, E, A);
        const eT = s?.expected ?? E.type;
        const aT = s?.actual ?? A.type;
        const n = s?.node ?? A.site.node;
        const earlier = s?.expectedNode ?? E.site.node;
        const pattern = ctx.parent(n.id)?.kind === 'ListPat';
        return {
          message: `The elements of this list${pattern ? ' pattern' : ''} have different types: ${show(eT, namer)} and ${show(aT, namer)}`,
          detail:
            `All elements of a list must have the same type. ` +
            `${cap(element(ctx, earlier))} is ${aType(eT, namer)}, but ${element(ctx, n)} is ${aType(aT, namer)}${why(m, A, n)}.` +
            differNote(m, s, E, A),
        };
      }
      break;
    case 'ANNOTATION_MISMATCH':
      if (E && A) return annotationMessage(m, E, A);
      break;
    case 'TYPE_MISMATCH':
      if (E && A) {
        const r = byReason(m, E, A);
        if (r) return r;
      }
      break;
    case 'RIGID_TYVAR':
      if (clash.kind === 'rigid') return rigidMessage(m, clash.rigidName, clash.other);
      break;
    case 'CIRCULAR_TYPE':
      if (clash.kind === 'circular') {
        const v = show(
          ctx.finalSubst.apply({ tag: 'var', id: clash.var, eq: false, overload: null }),
          namer,
        );
        const t = show(ctx.finalSubst.apply(clash.type), namer);
        const where = node ? code(ctx, node) : 'this code';
        return {
          message: `This needs an infinite type: ${v} would have to equal ${t}`,
          detail:
            `In ${where}, one value would need both type ${v} and type ${t}, which contains ${v} itself. ` +
            `No type can contain itself, so this cannot type check. This often comes from using a list where one ` +
            `element was meant (x vs xs), or a function where its result was meant (a missing argument).`,
        };
      }
      break;
    case 'NOT_EQUALITY_TYPE': {
      const t =
        clash.kind === 'not-equality' ? ctx.finalSubst.apply(clash.type) : (A?.type ?? null);
      if (t) {
        const printed = show(t, namer);
        const why =
          t.tag === 'arrow'
            ? 'Functions cannot be compared.'
            : isCon(t, 'real')
              ? 'Reals are not compared with =; use Real.== (or check that the difference is small).'
              : t.tag === 'rigid' || t.tag === 'var'
                ? `${printed} is a type variable without equality: write ''${printed.replace(/^'+/, '')} (two quotes) if values of this type must be compared with =.`
                : `${printed} does not support equality.`;
        return {
          message: `= and <> cannot compare ${typePlural(t, namer)}`,
          detail: `= and <> only work on equality types (the ones a type variable ''a can stand for). ${why}`,
        };
      }
      break;
    }
    case 'OVERLOAD_MISMATCH':
      if (clash.kind === 'not-in-overload-class') {
        const t = ctx.finalSubst.apply(clash.type);
        const found = overloadedOperator(ctx, clash, m.constraint);
        const op = found?.name ?? operatorOf(node);
        return {
          message: `${op ?? 'This operator'} works on ${CLASS_DESC[clash.cls]}, but here it is used on ${typePlural(t, namer)}`,
          detail:
            `${op ?? 'The operator'} is overloaded: it can be used at ${CLASS_DESC[clash.cls]}, and nothing else. Here its operands are ${typePlural(t, namer)}.` +
            (isTuple(t) ? curriedFnNote(ctx, found?.node ?? node) : ''),
        };
      }
      break;
    case 'RECORD_FIELDS':
      if (clash.kind === 'record-fields') return recordMessage(m, clash.missing, clash.extra);
      break;
    case 'UNRESOLVED_FLEX_RECORD':
      return {
        message: 'SML cannot tell which record type this is',
        detail:
          '#label and record patterns with ... need the whole record type to be known by the end of the declaration. ' +
          'Add a type annotation, for example (r : {name : string, age : int}).',
      };
    default:
      break;
  }
  return genericMessage(m);
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** " because ..." for the actual side, when its root cause is more than the site itself. */
function why(m: MessageInput, A: SideEvidence, n: AnyNode): string {
  if (A.site.node.id !== n.id) return '';
  const root = A.steps[0];
  return root && root !== A.steps[A.steps.length - 1] ? ` because ${m.evidence.because(root)}` : '';
}

/**
 * When the slot's whole types are not the clashing types themselves, say
 * where they differ: "The two types differ where one has string and the
 * other has int."
 */
function differNote(m: MessageInput, s: Slot | null, E: SideEvidence, A: SideEvidence): string {
  if (!s) return '';
  if (typeEquals(s.expected, E.type) && typeEquals(s.actual, A.type)) return '';
  const e = show(E.type, m.namer);
  const a = show(A.type, m.namer);
  if (e === a) return '';
  return ` The two types differ where one has ${e} and the other has ${a}.`;
}

/** " "three" is what (3; "three") returns." when the slot is the value of a let, sequence, if or case. */
function viaNote(m: MessageInput, s: Slot | null): string {
  if (!s?.via) return '';
  return ` ${code(m.ctx, s.node, 25)} is what ${code(m.ctx, s.via, 30)} returns.`;
}

/**
 * " foldr gives its function one pair, ..." when the code is inside a curried
 * fn given to a function that wants a function on pairs.
 */
function curriedFnNote(ctx: ExplainContext, at: AnyNode | null | undefined): string {
  if (!at) return '';
  for (const a of ctx.ancestors(at.id)) {
    if (a.kind !== 'FnExp' || a.rules.length !== 1) continue;
    const inner = a.rules[0]!.exp;
    if (inner.kind !== 'FnExp' || inner.rules.length !== 1) continue;
    const app = ctx.parent(a.id);
    if (app?.kind !== 'AppExp' || app.arg.id !== a.id) continue;
    const ft = ctx.finalType(app.fn.id);
    if (ft?.tag !== 'arrow' || ft.from.tag !== 'arrow' || !isTuple(ft.from.from)) continue;
    const x = code(ctx, a.rules[0]!.pat);
    const y = code(ctx, inner.rules[0]!.pat);
    return (
      ` ${code(ctx, spine(app).head, 20)} gives its function one pair, but this fn takes its arguments one at a time, so ${x} is the whole pair.` +
      ` To take the pair apart, write fn (${x}, ${y}) => ...`
    );
  }
  return '';
}

function enclosingFunName(ctx: ExplainContext, n: AnyNode): string | null {
  for (const a of ctx.ancestors(n.id)) if (a.kind === 'FunBind') return a.name.name;
  return null;
}

function operatorOf(node: AnyNode | undefined): string | null {
  if (!node) return null;
  if (node.kind === 'InfixAppExp') return node.op.name;
  if (node.kind === 'VarExp') return node.name.name;
  if (node.kind === 'AppExp' && node.fn.kind === 'VarExp') return node.fn.name.name;
  return null;
}

/**
 * A type the value restriction left as a dummy (?.X1) in the conflict: say
 * where it comes from, since nothing else ever has that type.
 */
function dummyNote(m: MessageInput, detail: string): string | null {
  const { ctx, expected: E, actual: A } = m;
  const dummy =
    [E?.type, A?.type]
      .filter((t): t is Type => !!t)
      .map(findDummy)
      .find((d) => d !== null) ?? null;
  if (!dummy) return null;
  const node = m.constraint ? ctx.node(m.constraint.prov.node) : undefined;
  let name: string | null = null;
  let line = 0;
  let isFunction = false;
  if (node)
    for (const u of ctx.nodes.values()) {
      if (u.kind !== 'VarExp' || !ctx.within(u.id, node.id)) continue;
      const t = ctx.finalType(u.id);
      if (!t || findDummy(t) !== dummy) continue;
      const def = ctx.definitionOf(u);
      if (def.kind !== 'pat') continue;
      name = u.name.name;
      line = ctx.line(def.pat.id);
      isFunction = t.tag === 'arrow';
      break;
    }
  const who = name ? `${name} (line ${line})` : 'a value declared earlier';
  const advice = isFunction
    ? `Declaring it as a function (fun ${name ?? 'f'} x = ... x) keeps it polymorphic.`
    : `Writing its type in the declaration (val ${name ?? 'x'} : ... = ...) fixes it to a real type.`;
  // The evidence may already have said where the placeholder comes from.
  if (detail.includes('could not be made polymorphic'))
    return `This is the value restriction: ${dummy} matches no other type. ${advice}`;
  return (
    `${dummy} is a placeholder type: ${who} was not made polymorphic because of the value restriction, ` +
    `so it got this one type, which no other value has. ${advice}`
  );
}

function findDummy(t: Type): string | null {
  switch (t.tag) {
    case 'con':
      if (t.con.path.length === 1 && t.con.path[0] === '?') return `?.${t.con.name}`;
      for (const a of t.args) {
        const d = findDummy(a);
        if (d) return d;
      }
      return null;
    case 'arrow':
      return findDummy(t.from) ?? findDummy(t.to);
    case 'record':
      for (const f of t.fields) {
        const d = findDummy(f.type);
        if (d) return d;
      }
      return null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Applications and operators
// ---------------------------------------------------------------------------

function appMessage(m: MessageInput, app: AppExp, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  const fnText = code(ctx, app.fn, 25);
  const s = slotOf(ctx, m.constraint, E, A);
  const n = s?.node ?? app.arg;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const nText = code(ctx, n, 25);
  if (s?.fn) {
    const fnType = ctx.finalType(app.fn.id);
    const param = fnType?.tag === 'arrow' ? fnType.from : null;
    const whole = s.component != null ? tupleField(param, s.component) : param;
    return fnPartMessage(
      m,
      s,
      E,
      A,
      whole
        ? s.component != null
          ? `The fn is the ${ordinal(s.component)} component of the argument of ${fnText}, which needs ${aType(whole, namer)} there.`
          : `The fn is passed to ${fnText}, which needs ${aType(whole, namer)}.`
        : `The fn is passed to ${fnText}.`,
    );
  }
  const message =
    s?.component != null
      ? `${fnText} expects ${aType(eT, namer)} as the ${ordinal(s.component)} component of its argument, but ${nText} is ${aType(aT, namer)}`
      : `${fnText} expects ${aType(eT, namer)}, but ${nText} is ${aType(aT, namer)}`;

  const fnType = ctx.finalType(app.fn.id);
  const sentences: string[] = [];
  const root = E.steps[0];
  const instance = instanceNote(m, app, s, eT);
  if (instance) sentences.push(instance);
  else if (root && root !== E.steps[E.steps.length - 1] && fnType)
    sentences.push(
      `${fnText} has type ${show(fnType, namer)} because ${m.evidence.rootPhrase(root)}.`,
    );
  else if (app.fn.kind === 'VarExp' && basisFact(ctx.definitionOf(app.fn).name))
    sentences.push(`${basisFact(ctx.definitionOf(app.fn).name)}.`);
  else if (fnType) sentences.push(`${fnText} has type ${show(fnType, namer)}.`);
  if (s?.component != null)
    sentences.push(
      `Here it is applied to ${code(ctx, app.arg)}, whose ${ordinal(s.component)} component ${nText} is ${aType(aT, namer)}${why(m, A, n)}.`,
    );
  else
    sentences.push(`Here it is applied to ${nText}, which is ${aType(aT, namer)}${why(m, A, n)}.`);
  return { message, detail: sentences.join(' ') + viaNote(m, s) + differNote(m, s, E, A) };
}

/**
 * The body or the pattern of a fn that was compared as a whole: "This fn must
 * return a bool, but its body x mod 2 is an int". `context` says where the
 * fn's type comes from.
 */
function fnPartMessage(
  m: MessageInput,
  s: Slot,
  E: SideEvidence,
  A: SideEvidence,
  context: string,
): Message {
  const { ctx, namer } = m;
  const text = code(ctx, s.node);
  const [verb, part] = s.fn?.part === 'parameter' ? ['take', 'pattern'] : ['return', 'body'];
  return {
    message: `This fn must ${verb} ${aType(s.expected, namer)}, but its ${part} ${text} is ${aType(s.actual, namer)}`,
    detail:
      `${context} Its ${part} ${text} has type ${show(s.actual, namer)}${why(m, A, s.node)}.` +
      differNote(m, s, E, A),
  };
}

/** Field k (1-based) of a tuple type. */
function tupleField(t: Type | null, k: number): Type | null {
  if (!t || t.tag !== 'record' || !isTuple(t)) return null;
  return t.fields[k - 1]?.type ?? null;
}

/**
 * A polymorphic function whose instance was fixed by another component of
 * the same argument: `snoc ([1, 2], 3)` with snoc : 'a list * 'a list list ->
 * 'a list list. The first component makes the second one's type.
 */
function instanceNote(m: MessageInput, app: AppExp, s: Slot | null, eT: Type): string | null {
  const { ctx, namer, expected: E } = m;
  if (!s?.component || app.arg.kind !== 'TupleExp' || !E) return null;
  const at = E.steps[0]?.other;
  if (!at) return null;
  const k = app.arg.elems.findIndex((e) => ctx.within(at.id, e.id));
  if (k < 0 || k + 1 === s.component) return null;
  const other = app.arg.elems[k]!;
  const ot = ctx.finalType(other.id);
  const generic = instantiatedFrom(ctx, app.fn);
  if (!ot || !generic) return null;
  const fnText = code(ctx, app.fn, 25);
  return (
    `${fnText} has type ${show(generic, namer)}. ` +
    `Its ${ordinal(k + 1)} component ${code(ctx, other, 25)} is ${aType(ot, namer)}, ` +
    `so the ${ordinal(s.component)} component must be ${aType(eT, namer)}.`
  );
}

/** The polymorphic type a name had before this use instantiated it (from the trace). */
function instantiatedFrom(ctx: ExplainContext, fn: AnyNode): Type | null {
  for (const t of ctx.input.traces)
    for (const line of t.lines)
      if (
        line.rule === 'instantiate' &&
        line.fact.kind === 'has-type' &&
        line.fact.subject.node === fn.id
      )
        return line.fact.type;
  return null;
}

/** Operators whose two operands have one type: the other operand is why this one must have it. */
const SAME_TYPE_OPS = new Set(['=', '<>', '<', '>', '<=', '>=', '+', '-', '*', '/', 'div', 'mod']);

function infixMessage(m: MessageInput, op: string, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer, code: dc } = m;
  const infix = ctx.node(m.constraint!.prov.node) as Extract<AnyNode, { kind: 'InfixAppExp' }>;
  const s = slotOf(ctx, m.constraint, E, A);
  const operand = s?.node ?? A.site.node;
  const opText = code(ctx, operand, 25);
  const role =
    s?.component === 1
      ? 'left operand'
      : s?.component === 2
        ? 'right operand'
        : A.site.role === 'left operand' || A.site.role === 'right operand'
          ? A.site.role
          : 'operand';
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const aE = aType(eT, namer);
  const aA = aType(aT, namer);
  const domain =
    m.constraint?.kind === 'equal'
      ? ctx.substAt(m.constraint.id).apply(m.constraint.expected)
      : null;
  const fact = operatorFactAt(ctx, infix.op, domain, namer);
  if (dc === 'STRING_CONCAT_PLUS')
    return {
      message: `+ adds numbers, but ${opText} is a string; strings are joined with ^`,
      detail: `${fact}, and ${opText} is a string. In SML, + never works on strings: write s1 ^ s2 to join two strings.`,
    };
  if (dc === 'CONS_VS_APPEND') {
    const lt = ctx.finalType(infix.left.id);
    const tip =
      op === '::'
        ? ':: adds one element at the front (x :: xs); @ joins two lists (xs @ ys). To add x at the end of xs, write xs @ [x].'
        : '@ joins two lists (xs @ ys); :: adds one element at the front (x :: xs). Put a single element in a list, [x], to use it with @.';
    const head =
      op === '::' && isCon(lt, 'list')
        ? `:: puts one element in front of a list, but its left operand ${code(ctx, infix.left, 25)} is already a list`
        : `The ${role} of ${op} must be ${aE}, but ${opText} is ${aA}`;
    return { message: head, detail: `${opText} has type ${show(aT, namer)}. ${tip}` };
  }
  // An operand that is a fn, compared as a whole: its body or pattern is the slot
  // (f o (fn s => s ^ "a"): the fn returns a string where an int is needed).
  if (s?.fn) {
    const whole = s.fn.node;
    const part =
      s.fn.part === 'result'
        ? `must return ${aE}, but it returns ${opText}, which is ${aA}`
        : `must take ${aE}, but it takes ${opText}, which is ${aA}`;
    return {
      message: `The ${role} of ${op} is a fn that ${part}`,
      detail:
        `${fact}. The ${role} ${code(ctx, whole, 30)} ${s.fn.part === 'result' ? 'returns' : 'takes'} ${opText}, which has type ${show(aT, namer)}${why(m, A, operand)}.` +
        differNote(m, s, E, A),
    };
  }
  const message = `The ${role} of ${op} must be ${aE}, but ${opText} is ${aA}`;
  let detail = `${fact}.`;
  if (SAME_TYPE_OPS.has(op) && s?.component) {
    const other = s.component === 1 ? infix.right : infix.left;
    const ot = ctx.finalType(other.id);
    if (ot && typeEquals(ot, eT))
      detail += ` The ${s.component === 1 ? 'right' : 'left'} operand ${code(ctx, other, 25)} is ${aType(ot, namer)}.`;
  }
  detail += ` ${opText} has type ${show(aT, namer)}${why(m, A, operand)}.`;
  detail += viaNote(m, s) + differNote(m, s, E, A);
  if (dc === 'INT_REAL_MIX')
    detail +=
      ' SML never converts between int and real by itself: use real n to turn an int into a real, ' +
      'round/trunc/floor to turn a real into an int, and write real literals with a decimal point (2.0).';
  return { message, detail };
}

/** `"a" + b`: + is not defined at string (an overload clash). */
function plusOnStrings(m: MessageInput, node: AnyNode | undefined): Message {
  const { ctx } = m;
  const operands =
    node?.kind === 'InfixAppExp'
      ? ` Here its operands, ${code(ctx, node.left, 20)} and ${code(ctx, node.right, 20)}, are strings.`
      : '';
  return {
    message: '+ adds numbers, but here it is used on strings; strings are joined with ^',
    detail:
      `+ works on numbers (int, real or word), and nothing else.${operands} ` +
      'In SML, + never works on strings: write s1 ^ s2 to join two strings.',
  };
}

function curriedMessage(m: MessageInput, app: AppExp): Message {
  const { ctx, namer } = m;
  // Find the whole application chain this node is part of.
  let top: AppExp = app;
  for (;;) {
    const p = ctx.parent(top.id);
    if (p?.kind === 'AppExp' && p.fn.id === top.id) top = p;
    else break;
  }
  const { head, args } = spine(top);
  const f = code(ctx, head, 25);
  const fType = ctx.finalType(head.id);
  const fT = fType ? show(fType, namer) : null;
  const argTexts = args.map((a) => ctx.text(a.id));
  // The rewrite, labelled like the verified fix that makes it ("possible" when none does).
  const rewrite = (to: string, from: string): string => {
    const same = (x: string) => x.replace(/[\s()]/g, '');
    const want = same(`${ctx.text(head.id)}${to.slice(f.length)}`);
    const fix = m.fixes?.find(
      (x) =>
        x.verified &&
        x.edits.length === 1 &&
        x.edits[0]!.span.start === top.span.start &&
        x.edits[0]!.span.end === top.span.end &&
        same(x.edits[0]!.newText) === want,
    );
    return `${fix?.confidence === 'likely' ? 'Likely' : 'Possible'} fix: write ${to} instead of ${from}.`;
  };
  if (app.arg.kind === 'TupleExp') {
    const elems = app.arg.elems.map((e) => wrapArg(ctx.text(e.id)));
    return {
      message: `${f} takes its arguments one at a time, but here it gets a tuple`,
      detail:
        `${f}${fT ? ` has type ${fT}: it` : ''} is curried, so each argument is passed separately. ` +
        rewrite(`${f} ${elems.join(' ')}`, `${f} ${ctx.text(app.arg.id)}`),
    };
  }
  return {
    message: `${f} takes one argument, a tuple, but here it gets ${args.length} separate arguments`,
    detail:
      `${f}${fT ? ` has type ${fT}: it` : ''} takes its arguments together as a tuple. ` +
      rewrite(`${f} (${argTexts.join(', ')})`, `${f} ${argTexts.map(wrapArg).join(' ')}`),
  };
}

function wrapArg(t: string): string {
  return /^[\w'.]+$|^\(.*\)$|^\[.*\]$|^".*"$/.test(t) ? t : `(${t})`;
}

function notFunctionMessage(m: MessageInput, app: AppExp): Message {
  const { ctx, namer } = m;
  const fnText = code(ctx, app.fn, 25);
  const t = ctx.finalType(app.fn.id);
  if (m.code === 'TOO_MANY_ARGS') {
    const { head, args } = spine(app);
    const h = code(ctx, head, 25);
    const headType = ctx.finalType(head.id);
    return {
      message: `${h} is given more arguments than it takes`,
      detail:
        (headType ? `${h} has type ${show(headType, namer)}, so ` : '') +
        `${fnText} is ${t ? aType(t, namer) : 'not a function'}, and it cannot be applied to ${code(ctx, app.arg, 25)}. ` +
        `Here ${h} is applied to ${args.length} arguments. Check for a missing operator, comma or parentheses.`,
    };
  }
  return {
    message: `${fnText} is not a function, but it is applied to ${code(ctx, app.arg, 25)}`,
    detail:
      `${fnText} is ${t ? aType(t, namer) : 'not a function'}. Only functions can be applied to arguments. ` +
      'Check for a missing operator or comma between the two.',
  };
}

// ---------------------------------------------------------------------------
// Rules with templates of their own
// ---------------------------------------------------------------------------

/** Templates chosen by the constraint's reason (bindings, andalso/orelse, raise, results). */
function byReason(m: MessageInput, E: SideEvidence, A: SideEvidence): Message | null {
  const { ctx, namer } = m;
  const c = m.constraint;
  if (!c) return null;
  const node = ctx.node(c.prov.node);
  const s = slotOf(ctx, c, E, A);
  const n = s?.node ?? A.site.node;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const nText = code(ctx, n);
  const realTip =
    m.code === 'INT_REAL_MIX'
      ? ' SML never converts between int and real by itself: write real literals with a decimal point (3.0), and use real n to turn an int into a real.'
      : '';
  switch (c.prov.reason) {
    case 'val-binding': {
      if (node?.kind !== 'ValBind') return null;
      const ann = annotatedName(node.pat);
      if (ann && s?.fn) {
        const declared = ctx.finalType(ann.pat.id);
        return fnPartMessage(
          m,
          s,
          E,
          A,
          `You wrote ${code(ctx, ann.pat)}${declared ? `, so the fn bound to ${ann.name} must have type ${show(declared, namer)}` : ''}.`,
        );
      }
      if (ann)
        return {
          message: `${ann.name} is declared as ${aType(eT, namer)}, but ${nText} is ${aType(aT, namer)}`,
          detail:
            `You wrote ${code(ctx, ann.pat)}, so the value bound to ${ann.name} must be ${aType(eT, namer)}. ` +
            `${nText} has type ${show(aT, namer)}${why(m, A, n)}.` +
            viaNote(m, s) +
            differNote(m, s, E, A) +
            realTip,
        };
      return {
        message: `The pattern ${code(ctx, node.pat)} is ${aType(eT, namer)}, but ${nText} is ${aType(aT, namer)}`,
        detail:
          `In val p = e, the pattern p and the expression e must have the same type. ` +
          `${nText} has type ${show(aT, namer)}${why(m, A, n)}.` +
          viaNote(m, s) +
          differNote(m, s, E, A) +
          realTip,
      };
    }
    case 'bool-operand': {
      if (node?.kind === 'WhileExp')
        return {
          message: `The condition of a while loop must be a bool, but ${nText} is ${aType(aT, namer)}`,
          detail: `while repeats its body as long as the condition is true, so the condition must be a bool. ${nText} has type ${show(aT, namer)}${why(m, A, n)}.`,
        };
      if (node?.kind === 'AndalsoExp' || node?.kind === 'OrelseExp') {
        const op = node.kind === 'AndalsoExp' ? 'andalso' : 'orelse';
        const side = ctx.within(n.id, node.left.id) ? 'left' : 'right';
        return {
          message: `The ${side} operand of ${op} must be a bool, but ${nText} is ${aType(aT, namer)}`,
          detail: `andalso and orelse combine two bools. ${nText} has type ${show(aT, namer)}${why(m, A, n)}.`,
        };
      }
      return null;
    }
    case 'raise': {
      const arg = aT.tag === 'arrow' && isCon(aT.to, 'exn') ? aT.from : null;
      return {
        message: `raise needs an exception (a value of type exn), but ${nText} is ${aType(aT, namer)}`,
        detail: arg
          ? `${nText} is an exception constructor that still needs its argument, ${aType(arg, namer)}: ` +
            `write raise ${nText} followed by the argument${isCon(arg, 'string') ? `, as in raise ${nText} "message"` : ''}.`
          : `Only exceptions can be raised. ${nText} has type ${show(aT, namer)}${why(m, A, n)}.` +
            (isCon(aT, 'string')
              ? ` To raise an error with a message, the Basis has Fail: raise Fail ${nText}.`
              : ''),
      };
    }
    case 'fun-result':
      return resultMessage(m, E, A);
    case 'annotation':
      return annotationMessage(m, E, A);
    default:
      return null;
  }
}

/** `x : int` or `(x : int)`: the name an annotated binding pattern declares. */
function annotatedName(p: Pat): { name: string; pat: Pat } | null {
  if (p.kind === 'AnnotPat') {
    const inner = p.pat;
    if (inner.kind === 'VarPat') return { name: inner.name.name, pat: p };
    if (inner.kind === 'AsPat') return { name: inner.name.name, pat: p };
    return null;
  }
  if (p.kind === 'AsPat' && p.ty) return { name: p.name.name, pat: p };
  return null;
}

/** The clause or fn a body belongs to. */
function ownerOf(ctx: ExplainContext, n: AnyNode) {
  if (n.kind === 'FunClause') return n;
  const p = ctx.parent(n.id);
  if (p?.kind === 'FunClause' && p.body.id === n.id) return p;
  if (p?.kind === 'MatchRule') {
    const o = ctx.parent(p.id);
    if (o?.kind === 'FnExp') return o;
  }
  return null;
}

/** The function a fn is passed to, and the parameter type it is passed at. */
function usedBy(ctx: ExplainContext, fn: AnyNode): { fn: string; param: Type | null } | null {
  let cur: AnyNode = fn;
  let p = ctx.parent(cur.id);
  // (fn ...) inside a tuple argument: the tuple is what is passed.
  if (p?.kind === 'TupleExp') {
    cur = p;
    p = ctx.parent(cur.id);
  }
  if (p?.kind !== 'AppExp' || p.arg.id !== cur.id) return null;
  const head = spine(p).head;
  const ft = ctx.finalType(p.fn.id);
  const param = cur.id === fn.id && ft?.tag === 'arrow' ? ft.from : null;
  return { fn: code(ctx, head, 25), param };
}

/** fun-result: the body of a function does not have the result type. */
function resultMessage(m: MessageInput, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  const c = m.constraint!;
  const node = ctx.node(c.prov.node);
  if (A.site.role === 'curried clause' && node?.kind === 'FunClause')
    return tooFewMessage(m, E, A, node);
  if (node && resultAnnotation(ctx, node)) return annotationMessage(m, E, A);
  const s = slotOf(ctx, c, E, A);
  const body = s?.node ?? A.site.node;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const bText = code(ctx, body);
  const owner = node ? ownerOf(ctx, node) : null;
  const root = E.steps[0];
  const because =
    root && root !== E.steps[E.steps.length - 1] ? ` because ${m.evidence.because(root)}` : '';
  if (owner?.kind === 'FnExp') {
    const user = usedBy(ctx, owner);
    return {
      message: s?.via
        ? `This fn must return ${aType(eT, namer)}, but its body returns ${bText}, which is ${aType(aT, namer)}`
        : `This fn must return ${aType(eT, namer)}, but its body ${bText} is ${aType(aT, namer)}`,
      detail:
        (user
          ? `The fn is passed to ${user.fn}, which needs ${user.param ? aType(user.param, namer) : `a function returning ${aType(eT, namer)}`}. `
          : `The result type of this fn is ${show(eT, namer)}${because}. `) +
        `Its body ${bText} has type ${show(aT, namer)}${why(m, A, body)}.` +
        differNote(m, s, E, A),
    };
  }
  const f = owner?.kind === 'FunClause' ? owner.name.name : enclosingFunName(ctx, body);
  return {
    message: s?.via
      ? `${f ?? 'This function'} must return ${aType(eT, namer)}, but its body returns ${bText}, which is ${aType(aT, namer)}`
      : `${f ?? 'This function'} must return ${aType(eT, namer)}, but its body ${bText} is ${aType(aT, namer)}`,
    detail:
      `A function's body has its result type (rule 2). ` +
      (because
        ? `The result type of ${f ?? 'the function'} is ${show(eT, namer)}${because}. `
        : '') +
      `${bText} has type ${show(aT, namer)}${why(m, A, body)}.` +
      differNote(m, s, E, A),
  };
}

function clauseResultMessage(m: MessageInput, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  if (m.constraint?.prov.reason === 'fun-result') return resultMessage(m, E, A);
  if (armOf(ctx, m.constraint)) return branchMessage(m, E, A);
  const s = slotOf(ctx, m.constraint, E, A);
  const body = s?.node ?? A.site.node;
  const earlier = s?.expectedNode ?? E.site.node;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const f = enclosingFunName(ctx, body);
  return {
    message: `The clauses of ${f ?? 'this function'} return different types: ${show(eT, namer)} and ${show(aT, namer)}`,
    detail:
      `Every clause of a function must return the same type (rule 6). ` +
      `An earlier clause returns ${code(ctx, earlier)}, which is ${aType(eT, namer)} (line ${ctx.line(earlier.id)}), ` +
      `but this clause returns ${code(ctx, body)}, which is ${aType(aT, namer)}.` +
      differNote(m, s, E, A),
  };
}

/** The fn whose arm a clause-result constraint is about (the arms of a fn are its clauses). */
function armOf(ctx: ExplainContext, c: Constraint | undefined): AnyNode | null {
  const rule = c ? ctx.parent(c.prov.node) : null;
  const owner = rule?.kind === 'MatchRule' ? ctx.parent(rule.id) : null;
  return owner?.kind === 'FnExp' ? owner : null;
}

function branchMessage(m: MessageInput, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  const s = slotOf(ctx, m.constraint, E, A);
  const n = s?.node ?? A.site.node;
  const earlier = s?.expectedNode ?? E.site.node;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const aE = aType(eT, namer);
  const aA = aType(aT, namer);
  const reason = m.constraint?.prov.reason;
  if (reason === 'if-branches')
    return {
      message: `The branches of this if have different types: ${show(eT, namer)} and ${show(aT, namer)}`,
      detail:
        `Both branches of an if must have the same type (rule 6). ` +
        `The then branch ${code(ctx, earlier)} is ${aE}, but the else branch ${code(ctx, n)} is ${aA}${why(m, A, n)}.` +
        differNote(m, s, E, A),
    };
  if (reason === 'handle')
    return {
      message: `The handler returns ${aA}, but the expression it handles is ${aE}`,
      detail:
        `In e handle p => h, the handler h must have the same type as e, because either one gives the result. ` +
        `${code(ctx, E.site.node)} is ${aE}, but ${code(ctx, n)} is ${aA}.`,
    };
  const owner = m.constraint ? ctx.node(m.constraint.prov.node) : undefined;
  const what = owner?.kind === 'FnExp' || armOf(ctx, m.constraint) ? 'fn' : 'case';
  return {
    message: `The arms of this ${what} return different types: ${show(eT, namer)} and ${show(aT, namer)}`,
    detail:
      `Every arm of a case (or fn) must return the same type (rule 6). ` +
      `An earlier arm returns ${code(ctx, earlier)}, which is ${aE} (line ${ctx.line(earlier.id)}), ` +
      `but this arm returns ${code(ctx, n)}, which is ${aA}${why(m, A, n)}.` +
      differNote(m, s, E, A),
  };
}

function patternMessage(m: MessageInput, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  const pat = named(m, A);
  const val = named(m, E);
  const p = pat.text;
  const aA = aType(pat.type, namer);
  const aE = aType(val.type, namer);
  const rule =
    "All patterns of a case (or of a function's clauses) match the same value, so they must have its type (rule 4).";
  const differ = partsNote(m, pat.type, val.type, E, A);
  if (m.constraint?.prov.reason === 'handle') {
    const what =
      'In e handle p => h, the patterns p match the exception that e raises, so each must be an exception (type exn): ' +
      'an exception constructor such as Div or Fail s, a variable, or _.';
    if (E.site.role === 'earlier pattern')
      return {
        message: `The patterns of this handler match different types: ${val.text} is ${aE}, but ${p} is ${aA}`,
        detail: `${what} ${val.text} (line ${ctx.line(E.site.node.id)}) has type ${show(val.type, namer)}, but ${p} has type ${show(pat.type, namer)}.${differ}`,
      };
    return {
      message: `A handler's pattern must match an exception, but ${p} is ${aA}`,
      detail: `${what} ${p} has type ${show(pat.type, namer)}.${differ}`,
    };
  }
  switch (E.site.role) {
    case 'earlier pattern':
      return {
        message: `The pattern ${p} is ${aA}, but an earlier pattern, ${val.text}, is ${aE}`,
        detail: `${rule} ${val.text} (line ${ctx.line(E.site.node.id)}) has type ${show(val.type, namer)}, but ${p} has type ${show(pat.type, namer)}.${differ}`,
      };
    case 'fn':
      return {
        message: `The pattern ${p} is ${aA}, but this fn's argument is ${aE}`,
        detail: `${rule} The argument has type ${show(val.type, namer)}${E.steps.length > 1 ? ` because ${m.evidence.because(E.steps[0]!)}` : ''}, but ${p} has type ${show(pat.type, namer)}.${differ}`,
      };
    default:
      return {
        message: `The pattern ${p} is ${aA}, but the value being matched, ${named(m, E, 25).text}, is ${aE}`,
        detail: `${rule} The value being matched, ${val.text}, has type ${show(val.type, namer)}${E.steps.length > 1 ? ` because ${m.evidence.because(E.steps[0]!)}` : ''}, but ${p} has type ${show(pat.type, namer)}.${differ}`,
      };
  }
}

/** A side's code, and a type that is true of that code (see evidence.ts, `subject`). */
function named(m: MessageInput, x: SideEvidence, max = 30): { text: string; type: Type } {
  const s = subject(m.ctx, x.site, x.type);
  return { text: s.text ?? code(m.ctx, x.site.node, max), type: s.type };
}

/** " The two types differ where ..." when the named types are not the clashing parts. */
function partsNote(m: MessageInput, a: Type, e: Type, E: SideEvidence, A: SideEvidence): string {
  if (typeEquals(a, A.type) && typeEquals(e, E.type)) return '';
  const x = show(E.type, m.namer);
  const y = show(A.type, m.namer);
  return x === y ? '' : ` The two types differ where one has ${x} and the other has ${y}.`;
}

function annotationMessage(m: MessageInput, E: SideEvidence, A: SideEvidence): Message {
  const { ctx, namer } = m;
  const c = m.constraint;
  const node = c ? ctx.node(c.prov.node) : undefined;
  const s = slotOf(ctx, c, E, A);
  const n = s?.node ?? A.site.node;
  const eT = s?.expected ?? E.type;
  const aT = s?.actual ?? A.type;
  const aE = aType(eT, namer);
  const aA = aType(aT, namer);
  const ann = node ? resultAnnotation(ctx, node) : null;
  if (node?.kind === 'FunClause' || A.site.role === 'body' || ann) {
    const f = node?.kind === 'FunClause' ? node.name.name : enclosingFunName(ctx, n);
    const annText = ann
      ? code(ctx, ann)
      : E.site.role === 'annotation'
        ? code(ctx, E.site.node)
        : null;
    const body = s?.via
      ? `its body returns ${code(ctx, n)}, which is ${aA}`
      : `its body ${code(ctx, n)} is ${aA}`;
    return {
      message: `${f ?? 'This function'} is declared to return ${aE}, but ${body}`,
      detail:
        (annText ? `You wrote the result type ${annText}. ` : '') +
        `${s?.via ? `The body returns ${code(ctx, n)}, which has` : `The body ${code(ctx, n)} has`} type ${show(aT, namer)}${why(m, A, n)}, so the two do not agree.` +
        differNote(m, s, E, A),
    };
  }
  return {
    message: `${code(ctx, n)} is ${aA}, but you wrote that it is ${aE}`,
    detail: `You wrote the type ${code(ctx, E.site.node)}. SML checks the code against it, and ${code(ctx, n)} has type ${show(aT, namer)}${why(m, A, n)}.`,
  };
}

function rigidMessage(m: MessageInput, name: string, other0: Type): Message {
  const { ctx, namer, expected: E, actual: A } = m;
  const other = show(ctx.finalSubst.apply(other0), namer);
  const node = m.constraint ? ctx.node(m.constraint.prov.node) : undefined;
  // The side whose type is the rigid variable, and the code that wants something else.
  const rigidSide = [A, E].find((s) => s && s.type.tag === 'rigid') ?? null;
  const otherSide = rigidSide === A ? E : A;
  let where = '';
  const r = rigidSide?.site.node;
  // The written type itself is one side when the code was typed on its own first.
  const written =
    r?.kind === 'AnnotPat'
      ? `${code(ctx, r.pat)} is declared as ${code(ctx, r.ty)}`
      : r && rigidSide?.site.role === 'annotation'
        ? `you wrote ${code(ctx, r)}`
        : null;
  if (rigidSide && otherSide)
    where = written
      ? ` ${written}, but ${otherSide.chain.summary}.`
      : ` Here ${code(ctx, rigidSide.site.node)} has type ${name}, but ${otherSide.chain.summary}.`;
  else if (node) where = ` The conflict is in ${code(ctx, node)}.`;
  return {
    message: `${name} must stay fully general, but this code makes it ${other}`,
    detail:
      `${name} is a type variable you wrote, so the code must work for every type ${name}.${where} ` +
      `Write the specific type in the annotation, or remove the annotation.`,
  };
}

function recordMessage(
  m: MessageInput,
  missing0: readonly string[],
  extra0: readonly string[],
): Message {
  const { ctx, namer } = m;
  const c = m.constraint;
  const node = c ? ctx.node(c.prov.node) : undefined;
  // A flexible record ({a:'a, ...}, from #a or a pattern with ...) allows other fields:
  // only the fields it needs and the other side lacks are a problem.
  const flexible = (t: Type | undefined) => t?.tag === 'record' && t.rest !== null;
  const eFlex = c?.kind === 'equal' && flexible(ctx.finalSubst.apply(c.expected));
  const aFlex = c?.kind === 'equal' && flexible(ctx.finalSubst.apply(c.actual));
  const missing = aFlex && !eFlex ? [] : missing0;
  const extra = eFlex && !aFlex ? [] : extra0;
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`missing ${missing.join(', ')}`);
  if (extra.length > 0) parts.push(`extra ${extra.join(', ')}`);
  if (c?.kind === 'equal' && node) {
    const eT = ctx.finalSubst.apply(c.expected);
    const aT = ctx.finalSubst.apply(c.actual);
    // #a applied to a record without a: say what #a needs.
    const label = missing[0];
    if (
      c.prov.reason === 'app-arg' &&
      node.kind === 'AppExp' &&
      node.fn.kind === 'SelectorExp' &&
      label !== undefined &&
      node.fn.label.name === label
    ) {
      const numeric = /^\d+$/.test(label);
      const what = numeric ? 'tuple with a component' : 'record with a field';
      return {
        message: `#${label} needs a ${what} ${label}, but ${code(ctx, node.arg, 25)} is ${aType(aT, namer)}`,
        detail:
          `#${label} selects the ${numeric ? 'component' : 'field'} ${label}, so it works on any ${numeric ? 'tuple' : 'record'} that has one, whatever its other ${numeric ? 'components' : 'fields'}. ` +
          `${code(ctx, node.arg, 25)} has type ${show(aT, namer)}, which has no ${numeric ? 'component' : 'field'} ${label}.`,
      };
    }
    const eSite = siteOf(ctx, c, 'expected', []);
    const aSite = siteOf(ctx, c, 'actual', []);
    // A record pattern with ... against a record without a field it names.
    if (eFlex !== aFlex) {
      const needed = eFlex ? missing0 : extra0;
      const flexSite = eFlex ? eSite : aSite;
      const closedSite = eFlex ? aSite : eSite;
      const closedT = eFlex ? aT : eT;
      const pat = [flexSite.node, ...ctx.ancestors(flexSite.node.id)].find(
        (n) => n.kind === 'RecordPat' && n.flexible,
      );
      if (pat && needed.length > 0) {
        const fields = `${needed.length === 1 ? 'a field' : 'fields'} ${needed.join(', ')}`;
        return {
          message: `The pattern ${code(ctx, pat, 25)} needs a record with ${fields}, but ${code(ctx, closedSite.node, 25)} is ${aType(closedT, namer)}`,
          detail:
            `A record pattern with ... matches any record that has the fields it names, whatever its other fields. ` +
            `${code(ctx, closedSite.node, 25)} has type ${show(closedT, namer)}, which has no ${needed.length === 1 ? 'field' : 'fields'} ${needed.join(', ')}.`,
        };
      }
    }
    const tuples = isTuple(eT) && isTuple(aT);
    const fieldNote = tuples ? '' : ` (${parts.join('; ')})`;
    const size = (t: Type) => (t.tag === 'record' ? t.fields.length : 0);
    const shape = tuples
      ? ` ${show(eT, namer)} has ${size(eT)} components, but ${show(aT, namer)} has ${size(aT)}.`
      : eFlex !== aFlex
        ? ` A record type with ... allows other fields, but the fields it names must be there (${parts.join('; ')}).`
        : ' Two record types are equal only if they have exactly the same field names.';
    switch (c.prov.reason) {
      case 'app-arg':
        if (node.kind === 'AppExp')
          return {
            message: `${code(ctx, node.fn, 25)} expects ${aType(eT, namer)}, but ${code(ctx, node.arg, 25)} is ${aType(aT, namer)}${fieldNote}`,
            detail: `A tuple or record type fixes its parts exactly.${shape}`,
          };
        break;
      case 'constructor': {
        const con =
          node.kind === 'ConAppPat'
            ? node.con.name
            : node.kind === 'AppExp'
              ? code(ctx, node.fn)
              : null;
        if (con)
          return {
            message: `${con} takes ${aType(eT, namer)}, but the pattern ${code(ctx, aSite.node)} is ${aType(aT, namer)}${fieldNote}`,
            detail: `A constructor pattern must give the constructor's argument its exact shape.${shape}`,
          };
        break;
      }
      case 'selector': {
        const label = missing[0];
        if (label !== undefined && node.kind === 'AppExp') {
          const numeric = /^\d+$/.test(label);
          return {
            message: `#${label} needs a ${numeric ? 'tuple with a component' : 'record with a field'} ${label}, but ${code(ctx, node.arg, 25)} is ${aType(aT, namer)}`,
            detail: `#${label} selects the ${numeric ? 'component' : 'field'} ${label}, so it only works on a ${numeric ? 'tuple' : 'record'} that has one. ${code(ctx, node.arg, 25)} has type ${show(aT, namer)}.`,
          };
        }
        break;
      }
      default:
        break;
    }
    return {
      message: `${code(ctx, aSite.node, 25)} is ${aType(aT, namer)}, but ${aType(eT, namer)} is expected here${fieldNote}`,
      detail: `${code(ctx, eSite.node, 25)} needs ${aType(eT, namer)}.${shape}`,
    };
  }
  return {
    message: `This record does not have the expected fields (${parts.join('; ')})`,
    detail: 'Two record types are equal only if they have exactly the same field names.',
  };
}

function genericMessage(m: MessageInput): Message {
  const { ctx, namer, expected: E, actual: A, clash } = m;
  if (E && A) {
    const s = slotOf(ctx, m.constraint, E, A);
    const n = s?.node ?? A.site.node;
    const eT = s?.expected ?? E.type;
    const aT = s?.actual ?? A.type;
    return {
      message: `${code(ctx, n)} is ${aType(aT, namer)}, but ${aType(eT, namer)} is expected here`,
      detail: `Expected: ${E.chain.summary}. Found: ${A.chain.summary}.` + differNote(m, s, E, A),
    };
  }
  if (clash.kind === 'mismatch') {
    const l = ctx.finalSubst.apply(clash.left);
    const r = ctx.finalSubst.apply(clash.right);
    return { message: `Expected ${aType(l, namer)}, but found ${aType(r, namer)}`, detail: '' };
  }
  return { message: 'This code does not type check', detail: '' };
}

/** Exported for tests: the wording of a class of overloaded operators. */
export function overloadClassText(cls: OverloadClass): string {
  return CLASS_DESC[cls];
}

export type { Type };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** An element of a list named by its place, as written: the second element "a". */
function element(ctx: ExplainContext, n: AnyNode): string {
  const p = ctx.parent(n.id);
  const k =
    p?.kind === 'ListExp' || p?.kind === 'ListPat' ? p.elems.findIndex((e) => e.id === n.id) : -1;
  return k >= 0 ? `the ${ordinal(k + 1)} element ${code(ctx, n)}` : code(ctx, n);
}

/**
 * A curried fun used with too few arguments in its own declaration (map xs for
 * map f xs), as SML/NJ finds it a second time: what the fun returns after its
 * first argument is used as a value, but its clauses make it a function.
 */
function tooFewMessage(
  m: MessageInput,
  E: SideEvidence,
  A: SideEvidence,
  clause: Extract<AnyNode, { kind: 'FunClause' }>,
): Message {
  const { ctx, namer } = m;
  const f = clause.name.name;
  const k = clause.params.length;
  const use = E.site.role === 'short use' ? E.site.node : null;
  return {
    message: use
      ? `${f} takes ${k} arguments, but ${code(ctx, use)} gives it fewer and uses the result as ${aType(E.type, namer)}`
      : `${f} takes ${k} arguments, but its result after one argument is used as ${aType(E.type, namer)}`,
    detail:
      `The clauses of ${f} take ${k} arguments (${code(ctx, clause, 30)}), so ${f} applied to fewer is a function that waits for the rest: ${show(A.type, namer)}. ` +
      (use
        ? `Here ${code(ctx, use)} (line ${ctx.line(use.id)}) is used as ${aType(E.type, namer)}${why(m, E, use)}. `
        : '') +
      `This is the same mistake as the error before, seen from the other side.`,
  };
}
