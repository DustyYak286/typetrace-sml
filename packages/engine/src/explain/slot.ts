/**
 * Slots: the piece of code a headline talks about.
 *
 * Evidence and blame work on the exact code that has the clashing type (the
 * element 1 in `map size [1, 2, 3]`), but a student reads the typing rule at
 * the level of its parts: the argument, an operand, an arm, an element. The
 * slot is that part, with its whole type and the whole type the rule wanted
 * there, so a headline can say "map size expects a string list, but
 * [1, 2, 3] is an int list" rather than comparing string with int.
 */
import type { AnyNode, Exp, FnExp } from '../contracts/ast.js';
import type { Constraint } from '../contracts/constraints.js';
import { isTupleRecord, type Type } from '../contracts/types.js';
import type { ExplainContext } from './context.js';
import type { SideEvidence } from './evidence.js';
import { bodyOwner } from './sites.js';

export interface Slot {
  /** The code the headline names. */
  readonly node: AnyNode;
  /** For a tuple argument or a pair of operands: which component (1-based) the slot is. */
  readonly component: number | null;
  /** The whole type the rule wanted for the slot. */
  readonly expected: Type;
  /** The slot's own whole type. */
  readonly actual: Type;
  /**
   * When the slot is the value a let, sequence, if or case ends with
   * (`Int.toString a` in `let ... in Int.toString a end`), the code it is the
   * value of. Such code has the expected type pushed into it, so the slot
   * names the value itself.
   */
  readonly via: AnyNode | null;
  /**
   * When the slot is the body or the pattern of a fn that was compared as a
   * whole (`List.filter (fn x => x mod 2)`): that fn, and which part the slot
   * is. `expected` and `actual` are then the types of that part.
   */
  readonly fn?: { readonly node: FnExp; readonly part: 'result' | 'parameter' };
  /**
   * For branches (clauses, arms, the two branches of an if): the code of the
   * earlier branch that `expected` is the type of, at the same level as `node`
   * (the whole pair `(1, true)`, not its component `true`).
   */
  readonly expectedNode?: AnyNode;
}

export function slotOf(
  ctx: ExplainContext,
  c: Constraint | undefined,
  E: SideEvidence | null,
  A: SideEvidence | null,
): Slot | null {
  if (!c || c.kind !== 'equal' || !E || !A) return null;
  const node = ctx.node(c.prov.node);
  if (!node) return null;
  const leaf = A.site.node;
  const final = (n: AnyNode | null | undefined): Type | null =>
    n ? (n.id === leaf.id && !typeOfNode(ctx, n) ? A.type : typeOfNode(ctx, n)) : null;
  const make = (
    n: AnyNode | null | undefined,
    expected: Type | null,
    component: number | null = null,
  ): Slot | null => {
    if (!n || !expected) return null;
    const part =
      A.site.role === 'fn result' ? 'result' : A.site.role === 'fn parameter' ? 'parameter' : null;
    if (part && n.kind === 'FnExp' && ctx.parent(leaf.id)?.id === n.rules[0]?.id) {
      const want =
        expected.tag === 'arrow' ? (part === 'result' ? expected.to : expected.from) : null;
      return {
        node: leaf,
        component,
        expected: want ?? E.type,
        actual: final(leaf) ?? A.type,
        via: null,
        fn: { node: n, part },
      };
    }
    const t = tailHolding(ctx, n, leaf);
    if (t.id !== n.id) {
      const own = t.id === leaf.id && A.site.rest.length === 0 ? A.type : final(t);
      if (own) return { node: t, component, expected, actual: own, via: n };
    }
    const actual = final(n);
    return actual ? { node: n, component, expected, actual, via: null } : null;
  };
  const inside = (n: AnyNode | null | undefined): boolean => !!n && ctx.within(leaf.id, n.id);
  /**
   * Branches compared whole: the one that holds the actual side, against the
   * earlier one that holds the expected side (each as the value it ends with).
   */
  const branches = (all: readonly AnyNode[] | null | undefined): Slot | null => {
    const a = all?.find(inside);
    const e = all?.find((b) => b !== a && ctx.within(E.site.node.id, b.id));
    if (!e) return make(a, final(E.site.node));
    const te = tailHolding(ctx, e, E.site.node);
    const eT = te.id === E.site.node.id && E.site.rest.length === 0 ? E.type : final(te);
    const s = make(a, eT);
    return s && { ...s, expectedNode: te };
  };

  switch (c.prov.reason) {
    case 'app-arg': {
      if (node.kind !== 'AppExp' || !inside(node.arg)) return null;
      const fnType = ctx.finalType(node.fn.id);
      const param = fnType?.tag === 'arrow' ? fnType.from : null;
      if (node.arg.kind === 'TupleExp' && leaf.id !== node.arg.id) {
        const k = node.arg.elems.findIndex((e) => inside(e));
        if (k >= 0) return make(node.arg.elems[k], field(param, k + 1), k + 1);
      }
      return make(node.arg, param);
    }
    case 'infix-operands': {
      if (node.kind !== 'InfixAppExp') return null;
      const k = inside(node.left) ? 1 : inside(node.right) ? 2 : 0;
      if (k === 0) return null;
      const opType = ctx.finalType(node.op.id);
      const domain =
        opType?.tag === 'arrow'
          ? opType.from
          : ctx.finalSubst.apply(ctx.substAt(c.id).apply(c.expected));
      return make(k === 1 ? node.left : node.right, field(domain, k), k);
    }
    case 'list-elems': {
      // The elements compared whole: [(1, "a"), ("b", 2)] has elements int * string and
      // string * int, though they first differ at 1 and "b".
      const first = c.prov.related[0] !== undefined ? ctx.node(c.prov.related[0]) : null;
      const holder = first ? ctx.parent(first.id) : ctx.parent(E.site.node.id);
      const list =
        holder?.kind === 'ListExp' || holder?.kind === 'ListPat'
          ? holder
          : node.kind === 'ListExp' || node.kind === 'ListPat'
            ? node
            : null;
      if (!list) return null;
      return branches(list.elems);
    }
    case 'match-result': {
      const rules =
        node.kind === 'CaseExp' || node.kind === 'FnExp' || node.kind === 'HandleExp'
          ? node.rules
          : rulesAround(ctx, E.site.node);
      return branches(rules?.map((r) => r.exp));
    }
    case 'if-branches':
      if (node.kind !== 'IfExp') return null;
      return branches([node.then, node.else]);
    case 'clause-result': {
      // The body of a fun's clause, or an arm of a fn.
      const owner = ctx.parent(node.id);
      if (owner?.kind === 'MatchRule') return branches(rulesAround(ctx, node)?.map((r) => r.exp));
      const clause =
        owner?.kind === 'FunClause'
          ? owner
          : [...ctx.ancestors(leaf.id)].find((a) => a.kind === 'FunClause');
      const bind = clause ? ctx.parent(clause.id) : null;
      return bind?.kind === 'FunBind' ? branches(bind.clauses.map((cl) => cl.body)) : null;
    }
    case 'fun-result':
      return make(
        node.kind === 'FunClause' ? node.body : node,
        resultType(ctx, node) ?? ctx.finalSubst.apply(c.expected),
      );
    case 'val-binding':
      return node.kind === 'ValBind'
        ? make(node.exp, final(node.pat) ?? ctx.finalSubst.apply(c.expected))
        : null;
    case 'annotation':
      // (e : t) checked inside e (the true of [true] : int list): the whole e against t.
      if (node.kind === 'AnnotExp' && inside(node.exp)) return make(node.exp, final(node));
      if (node.kind === 'FunClause' && node.resultTy && inside(node.body))
        return make(node.body, resultType(ctx, node) ?? ctx.finalSubst.apply(c.expected));
      return null;
    case 'bool-operand':
    case 'if-cond':
    case 'raise':
      return make(A.site.node, ctx.finalSubst.apply(c.expected));
    default:
      return null;
  }
}

/**
 * The value `outer` ends with, through lets, sequences, ifs and cases, that
 * holds `inner` (`outer` itself when `inner` is not in such a value). Code in
 * those places has the expected type pushed into it, so its own type is the
 * value's.
 */
function tailHolding(ctx: ExplainContext, outer: AnyNode, inner: AnyNode): AnyNode {
  const holds = (n: AnyNode | undefined): n is AnyNode => !!n && ctx.within(inner.id, n.id);
  let cur = outer;
  for (;;) {
    let next: AnyNode | undefined;
    if (cur.kind === 'LetExp') next = cur.body[cur.body.length - 1];
    else if (cur.kind === 'SeqExp') next = cur.exps[cur.exps.length - 1];
    else if (cur.kind === 'IfExp') next = holds(cur.then) ? cur.then : cur.else;
    else if (cur.kind === 'CaseExp') next = cur.rules.find((r) => holds(r.exp))?.exp;
    if (!holds(next)) return cur;
    cur = next;
  }
}

function typeOfNode(ctx: ExplainContext, n: AnyNode): Type | null {
  return ctx.finalType(n.id);
}

/** Field k (1-based) of a tuple type. */
function field(t: Type | null, k: number): Type | null {
  if (!t || t.tag !== 'record' || !isTupleRecord(t)) return null;
  return t.fields[k - 1]?.type ?? null;
}

/** The rules of the case, fn or handle an arm expression belongs to. */
function rulesAround(ctx: ExplainContext, armExp: AnyNode): readonly { exp: Exp }[] | null {
  const rule = ctx.parent(armExp.id);
  if (rule?.kind !== 'MatchRule') return null;
  const owner = ctx.parent(rule.id);
  if (owner?.kind === 'CaseExp' || owner?.kind === 'FnExp' || owner?.kind === 'HandleExp')
    return owner.rules;
  return null;
}

/** The fn or fun clause whose result a fun-result constraint is about. */
export function resultOwner(ctx: ExplainContext, c: Constraint) {
  const n = ctx.node(c.prov.node);
  return n ? (n.kind === 'FunClause' ? n : bodyOwner(ctx, n)) : null;
}

/**
 * The whole result type of the function whose body (or clause) `n` is: the
 * type a fun-result constraint checks the body against, before inference pushed it
 * into the body's parts (the int of [true] against int list).
 */
export function resultType(ctx: ExplainContext, n: AnyNode): Type | null {
  const owner = n.kind === 'FunClause' ? n : bodyOwner(ctx, n);
  if (!owner) return null;
  if (owner.kind === 'FnExp') {
    const t = ctx.finalType(owner.id);
    return t?.tag === 'arrow' ? t.to : null;
  }
  const bind = ctx.parent(owner.id);
  let t = bind?.kind === 'FunBind' ? ctx.finalType(bind.name.id) : null;
  for (let i = 0; i < owner.params.length; i++) t = t?.tag === 'arrow' ? t.to : null;
  return t;
}
