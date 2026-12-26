/**
 * Classify a RawClash into a specific DiagnosticCode, from the constraint's
 * Reason, the shapes of the two types and the code around it. `OTHER` must
 * stay rare: the blame benchmark counts it.
 */
import type { AnyNode, AppExp, Exp } from '../contracts/ast.js';
import type { Constraint, RawClash } from '../contracts/constraints.js';
import type { DiagnosticCode } from '../contracts/diagnostics.js';
import { freeVars, isTupleRecord, type Type } from '../contracts/types.js';
import type { ExplainContext } from './context.js';
import { resultAnnotation } from './sites.js';

export interface Classified {
  readonly code: DiagnosticCode;
  /** The application or infix node the clash is about, when there is one. */
  readonly app: AppExp | null;
}

const ARITH = new Set(['+', '-', '*', '/', 'div', 'mod', '~', 'abs']);

export function isCon(t: Type | null, name: string): boolean {
  return !!t && t.tag === 'con' && t.con.name === name && t.con.path.length === 0;
}

export function isTuple(t: Type | null): boolean {
  return !!t && t.tag === 'record' && isTupleRecord(t);
}

function intReal(a: Type | null, b: Type | null): boolean {
  return (isCon(a, 'int') && isCon(b, 'real')) || (isCon(a, 'real') && isCon(b, 'int'));
}

/**
 * The overloaded operator a not-in-overload-class clash is about. The clash's
 * constraint may be the operator's own overload constraint, or a later
 * constraint that bound the operator's type variable to a type outside its
 * class (`x + y` used where a string is needed); then the overload
 * constraint of the same declaration whose variable occurs in it.
 */
export function overloadedOperator(
  ctx: ExplainContext,
  clash: RawClash,
  c: Constraint | undefined,
): { name: string; node: AnyNode | null } | null {
  if (!c) return null;
  const nodeOf = (k: Constraint) => {
    const n = ctx.node(k.prov.node) ?? null;
    if (n?.kind === 'LongId') {
      const p = ctx.parent(n.id);
      if (p?.kind === 'InfixAppExp' || p?.kind === 'VarExp') return p;
    }
    return n;
  };
  if (c.kind === 'overload') return { name: c.operator, node: nodeOf(c) };
  if (clash.kind !== 'not-in-overload-class') return null;
  const dec = ctx.topDecOf(c.prov.node);
  const sub = ctx.substAt(c.id);
  const inC = new Set<number>(
    c.kind === 'equal'
      ? [...freeVars(sub.apply(c.expected)), ...freeVars(sub.apply(c.actual))]
      : freeVars(sub.apply(c.type)),
  );
  const cands = [...ctx.constraints.values()].filter(
    (o): o is Extract<Constraint, { kind: 'overload' }> =>
      o.kind === 'overload' &&
      o.cls === clash.cls &&
      (!dec || ctx.topDecOf(o.prov.node)?.id === dec.id),
  );
  const hit =
    cands.find((o) => freeVars(sub.apply(o.type)).some((v) => inC.has(v))) ??
    (cands.length === 1 ? cands[0] : undefined);
  return hit ? { name: hit.operator, node: nodeOf(hit) } : null;
}

/** Collect the arguments of a curried application chain: f a b c -> [f, a, b, c]. */
export function spine(e: Exp): { head: Exp; args: Exp[]; apps: AppExp[] } {
  const args: Exp[] = [];
  const apps: AppExp[] = [];
  let cur: Exp = e;
  while (cur.kind === 'AppExp') {
    args.unshift(cur.arg);
    apps.unshift(cur);
    cur = cur.fn;
  }
  return { head: cur, args, apps };
}

export function classify(
  ctx: ExplainContext,
  clash: RawClash,
  c: Constraint | undefined,
  left: Type | null,
  right: Type | null,
): Classified {
  const none = (code: DiagnosticCode): Classified => ({ code, app: null });
  switch (clash.kind) {
    case 'circular':
      return none('CIRCULAR_TYPE');
    case 'rigid':
      return none(c?.prov.reason === 'annotation' ? 'ANNOTATION_MISMATCH' : 'RIGID_TYVAR');
    case 'record-fields':
      return none('RECORD_FIELDS');
    case 'not-equality':
      return none('NOT_EQUALITY_TYPE');
    case 'unresolved-flex-record':
      return none('UNRESOLVED_FLEX_RECORD');
    case 'not-in-overload-class': {
      const op = overloadedOperator(ctx, clash, c)?.name ?? null;
      const t = ctx.finalSubst.apply(clash.type);
      if (op === '+' && isCon(t, 'string')) return none('STRING_CONCAT_PLUS');
      return none('OVERLOAD_MISMATCH');
    }
    case 'mismatch':
      break;
  }
  if (!c) return none('TYPE_MISMATCH');
  const node = ctx.node(c.prov.node);
  switch (c.prov.reason) {
    case 'app-arg':
    case 'app-fn':
      return classifyApp(ctx, c, node, left, right);
    case 'infix-operands':
      return none(classifyInfix(ctx, node, left, right));
    case 'if-cond':
      return none('IF_CONDITION_NOT_BOOL');
    case 'if-branches':
    case 'match-result':
      return none('BRANCH_MISMATCH');
    case 'handle':
      // A handler's pattern must match exceptions; its result must agree with the body.
      return none(node && handlerPattern(ctx, node) ? 'CASE_PATTERN_MISMATCH' : 'BRANCH_MISMATCH');
    case 'match-pattern':
      return none('CASE_PATTERN_MISMATCH');
    case 'clause-result':
      return none('CLAUSE_RESULT_MISMATCH');
    case 'clause-params':
      return none('CLAUSE_PARAM_MISMATCH');
    case 'list-elems':
      return none('LIST_ELEMS_MISMATCH');
    case 'annotation':
      return none('ANNOTATION_MISMATCH');
    case 'fun-result': {
      if (node && resultAnnotation(ctx, node)) return none('ANNOTATION_MISMATCH');
      // The body of a fn: its result type comes from where the fn is used.
      const owner = node ? ctx.parent(node.id) : null;
      if (owner?.kind === 'MatchRule' && ctx.parent(owner.id)?.kind === 'FnExp')
        return none(intReal(left, right) ? 'INT_REAL_MIX' : 'TYPE_MISMATCH');
      return none('CLAUSE_RESULT_MISMATCH');
    }
    case 'selector':
      return none('RECORD_FIELDS');
    case 'equality':
      return none('NOT_EQUALITY_TYPE');
    case 'overload':
      return none(
        isCon(right, 'string') || isCon(left, 'string')
          ? 'STRING_CONCAT_PLUS'
          : 'OVERLOAD_MISMATCH',
      );
    case 'constructor':
      return none('ARG_MISMATCH');
    case 'signature-match':
      return none('SIG_VALUE_TYPE');
    case 'type-sharing':
      return none('SIG_TYPE_DEF');
    case 'bool-operand':
    case 'raise':
    case 'val-binding':
    case 'tuple-record':
    case 'var-use':
    case 'recursive-use':
    case 'fun-param':
    case 'literal':
    case 'overload-default':
      return none(intReal(left, right) ? 'INT_REAL_MIX' : 'TYPE_MISMATCH');
  }
}

function classifyApp(
  ctx: ExplainContext,
  c: Constraint,
  node: AnyNode | undefined,
  left: Type | null,
  right: Type | null,
): Classified {
  if (!node || node.kind !== 'AppExp') return { code: 'ARG_MISMATCH', app: null };
  const app = node;
  const subst = ctx.finalSubst;
  if (c.prov.reason === 'app-fn') {
    // f x y where f x is not a function: too many arguments (or a missing tuple).
    if (app.fn.kind === 'AppExp') {
      const { head, args } = spine(app.fn);
      const headType = ctx.finalType(head.id);
      // f a b for a tupled f: curried by mistake, when a, b, ... are the tuple's parts.
      if (
        headType?.tag === 'arrow' &&
        args[0]?.kind !== 'TupleExp' &&
        tupledFor(ctx, subst.apply(headType.from), chainArgs(ctx, app))
      )
        return { code: 'CURRIED_VS_TUPLED', app };
      return { code: 'TOO_MANY_ARGS', app };
    }
    return { code: 'NOT_A_FUNCTION', app };
  }
  // app-arg. A constraint checked down into a tuple argument is about one
  // component, so the parameter type comes from the function's own type.
  const fnType0 = ctx.finalType(app.fn.id);
  const param =
    fnType0?.tag === 'arrow'
      ? fnType0.from
      : c.kind === 'equal'
        ? ctx.substAt(c.id).apply(c.expected)
        : left;
  const parent = ctx.parent(app.id);
  const curriedUse = parent?.kind === 'AppExp' && parent.fn.id === app.id;
  if (
    isTuple(param) &&
    app.arg.kind !== 'TupleExp' &&
    curriedUse &&
    tupledFor(ctx, param, chainArgs(ctx, app))
  )
    return { code: 'CURRIED_VS_TUPLED', app };
  // A tuple for a curried function: only when it takes the tuple's parts one at a time.
  if (
    app.arg.kind === 'TupleExp' &&
    (!param || (!isTuple(param) && param.tag !== 'var')) &&
    curriedFor(
      fnType0,
      app.arg.elems.map((e) => ctx.finalType(e.id)),
    )
  )
    return { code: 'CURRIED_VS_TUPLED', app };
  if (intReal(left, right)) return { code: 'INT_REAL_MIX', app };
  const head = spine(app).head;
  if (
    head.kind === 'VarExp' &&
    (head.name.name === '@' || head.name.name === '::') &&
    ctx.isBasis(head.name)
  )
    return { code: 'CONS_VS_APPEND', app };
  return { code: 'ARG_MISMATCH', app };
}

/** The arguments of the whole application chain `f a b c` that `app` is part of. */
function chainArgs(ctx: ExplainContext, app: AppExp): Exp[] {
  let top: AppExp = app;
  for (;;) {
    const p = ctx.parent(top.id);
    if (p?.kind === 'AppExp' && p.fn.id === top.id) top = p;
    else break;
  }
  return spine(top).args;
}

/** f (a, b) for an f that takes a and b one at a time: a curried parameter for each part, of its type. */
function curriedFor(fnType: Type | null, parts: readonly (Type | null)[]): boolean {
  const sub = new Map<number, Type>();
  let t = fnType;
  for (const p of parts) {
    if (t?.tag !== 'arrow' || !p || !unifiable(t.from, p, sub)) return false;
    t = t.to;
  }
  return parts.length >= 2;
}

/**
 * f a b for an f that takes the pair (a, b): one argument for each component,
 * of its type. (The first one was given to f already, so its type may have
 * become the whole tuple.)
 */
function tupledFor(ctx: ExplainContext, param: Type | null, args: readonly Exp[]): boolean {
  if (!param || param.tag !== 'record' || !isTupleRecord(param)) return false;
  if (param.fields.length !== args.length) return false;
  const sub = new Map<number, Type>();
  return args.every((a, i) => {
    const t = ctx.finalType(a.id);
    if (!t) return false;
    const want = param.fields[i]!.type;
    if (i === 0 && !unifiable(want, t, new Map(sub))) return unifiable(param, t, sub);
    return unifiable(want, t, sub);
  });
}

/**
 * Whether two types can be made equal: a quick check for classification (no
 * occurs check; overloading and equality are not looked at).
 */
function unifiable(a: Type, b: Type, sub: Map<number, Type>): boolean {
  const walk = (t: Type): Type => {
    while (t.tag === 'var' && sub.has(t.id)) t = sub.get(t.id)!;
    return t;
  };
  const x = walk(a);
  const y = walk(b);
  if (x.tag === 'var') {
    if (!(y.tag === 'var' && y.id === x.id)) sub.set(x.id, y);
    return true;
  }
  if (y.tag === 'var') {
    sub.set(y.id, x);
    return true;
  }
  switch (x.tag) {
    case 'rigid':
      return y.tag === 'rigid' && y.id === x.id;
    case 'arrow':
      return y.tag === 'arrow' && unifiable(x.from, y.from, sub) && unifiable(x.to, y.to, sub);
    case 'record':
      return (
        y.tag === 'record' &&
        x.fields.length === y.fields.length &&
        x.fields.every((f) => {
          const g = y.fields.find((h) => h.label === f.label);
          return !!g && unifiable(f.type, g.type, sub);
        })
      );
    case 'con':
      return (
        y.tag === 'con' &&
        x.con.stamp === y.con.stamp &&
        x.args.every((t, i) => !!y.args[i] && unifiable(t, y.args[i]!, sub))
      );
  }
}

function classifyInfix(
  ctx: ExplainContext,
  node: AnyNode | undefined,
  left: Type | null,
  right: Type | null,
): DiagnosticCode {
  if (!node || node.kind !== 'InfixAppExp') return 'ARG_MISMATCH';
  // The program's own +, ::, ... is just a function: no Basis mistake to name.
  if (!ctx.isBasis(node.op)) return 'ARG_MISMATCH';
  const op = node.op.name;
  const lt = ctx.finalType(node.left.id);
  const rt = ctx.finalType(node.right.id);
  if (op === '::' || op === '@') {
    if (op === '@' && (!isCon(lt, 'list') || !isCon(rt, 'list'))) return 'CONS_VS_APPEND';
    if (op === '::' && (isCon(lt, 'list') || !isCon(rt, 'list'))) return 'CONS_VS_APPEND';
    return 'ARG_MISMATCH';
  }
  if (
    ARITH.has(op) &&
    (isCon(lt, 'string') || isCon(rt, 'string') || isCon(left, 'string') || isCon(right, 'string'))
  )
    return op === '+' ? 'STRING_CONCAT_PLUS' : 'ARG_MISMATCH';
  if (intReal(left, right) || intReal(lt, rt)) return 'INT_REAL_MIX';
  return 'ARG_MISMATCH';
}

/** True when `n` is the pattern of a rule of a `handle` (it must match exceptions). */
export function handlerPattern(ctx: ExplainContext, n: AnyNode): boolean {
  const rule = ctx.parent(n.id);
  return (
    rule?.kind === 'MatchRule' && rule.pat.id === n.id && ctx.parent(rule.id)?.kind === 'HandleExp'
  );
}
