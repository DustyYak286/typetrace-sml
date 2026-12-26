/**
 * Sites: which piece of code stands behind each side of a constraint.
 *
 * A constraint `expected = actual` comes from one typing rule applied at one
 * node (its provenance). Each side of it is the type of some smaller piece of
 * code: in `f x` the expected side is f's parameter type and the actual side
 * is x's type. Explanations and blame need that piece, so this module maps
 * (constraint, side, path) to a node, following the conventions agreed with
 * Inference (CONTRIBUTING.md, contracts/constraints.ts):
 *
 * - app-arg: node = the AppExp; expected = the function's parameter type,
 *   actual = the argument's type.
 * - app-fn: expected = `argType -> 'r`, actual = the function's type.
 * - infix-operands: node = the InfixAppExp; expected = the operator's domain,
 *   actual = (left type, right type).
 * - clause-*, match-result, if-branches, list-elems: expected = the first
 *   clause/branch/element, actual = the later one; prov.related holds the
 *   first one's node.
 */
import type { AnyNode, Exp, FnExp, FunClause, NodeId, Pat, TyExp } from '../contracts/ast.js';
import type { Constraint } from '../contracts/constraints.js';
import type { Span } from '../contracts/span.js';
import { typeEquals } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import type { ExplainContext } from './context.js';
import { parseSegment } from './subst.js';

export type Side = 'expected' | 'actual';

export interface Site {
  /** The code this side of the constraint is about. */
  readonly node: AnyNode;
  /**
   * How that code relates to the rule, for sentences: "argument",
   * "function", "left operand", "right operand", "operator", "first branch",
   * "condition", "annotation", "pattern", "body", ...
   */
  readonly role: SiteRole;
  /** The part of the path that was not used to pick the node. */
  readonly rest: readonly string[];
}

export type SiteRole =
  | 'function'
  | 'applied'
  | 'argument'
  | 'application'
  | 'operator'
  | 'left operand'
  | 'right operand'
  | 'condition'
  | 'if'
  | 'then branch'
  | 'else branch'
  | 'earlier element'
  | 'element'
  | 'earlier clause'
  | 'clause'
  | 'earlier arm'
  | 'arm'
  | 'scrutinee'
  | 'earlier pattern'
  | 'pattern'
  | 'fn'
  | 'fn result'
  | 'fn parameter'
  | 'annotation'
  | 'annotated'
  | 'body'
  | 'function name'
  | 'constructor'
  | 'binding pattern'
  | 'bound expression'
  | 'raised'
  | 'handled'
  | 'handler'
  | 'operand'
  /** A clause of a curried fun after its first argument: a function of the others. */
  | 'curried clause'
  /** A use of a curried fun with fewer arguments than its clauses take. */
  | 'short use'
  | 'node';

const site = (node: AnyNode, role: SiteRole, rest: readonly string[] = []): Site => ({
  node,
  role,
  rest,
});

const isPatNode = (n: AnyNode): n is Pat => n.kind.endsWith('Pat');

/** First path segment as a tuple/record component label, if it is one. */
function component(path: readonly string[]): string | null {
  const s = path[0];
  if (s === undefined) return null;
  const seg = parseSegment(s);
  return seg && seg.kind === 'field' && /^(tuple|record|field)?\.?\d+$|^tuple\./.test(s)
    ? seg.label
    : null;
}

export function siteOf(
  ctx: ExplainContext,
  c: Constraint,
  side: Side,
  path: readonly string[],
): Site {
  const node = ctx.node(c.prov.node);
  const related = c.prov.related.map((id) => ctx.node(id)).filter((n): n is AnyNode => !!n);
  if (!node) return site(ctx.program, 'node', path);
  const s = descend(ctx, rawSite(ctx, c, node, related, side, path));
  return side === 'actual' ? refine(ctx, c, node, s, path) : s;
}

/**
 * A fn typed on its own and then compared as a whole (`List.filter (fn x =>
 * x mod 2)`, `val f : 'a -> 'a = fn x => x + 1`): when the two sides part in
 * its result or its parameter, the code to talk about is the fn's body or
 * its pattern. Only for a fn with one rule, where that code is unique.
 */
export function intoFn(s: Site): Site {
  const n = s.node;
  if (n.kind !== 'FnExp' || n.rules.length !== 1 || s.rest.length === 0) return s;
  const seg = parseSegment(s.rest[0]!);
  const rule = n.rules[0]!;
  if (seg?.kind === 'to') return site(rule.exp, 'fn result', s.rest.slice(1));
  if (seg?.kind === 'from') return site(rule.pat, 'fn parameter', s.rest.slice(1));
  return s;
}

const sameSpan = (a: Span, b: Span) => a.start === b.start && a.end === b.end;
const contains = (a: Span, b: Span) => a.start <= b.start && b.end <= a.end;

/** Code that only groups other code: a conflict inside it is about one of its parts. */
const GROUPING = new Set([
  'TupleExp',
  'ListExp',
  'RecordExp',
  'CaseExp',
  'IfExp',
  'LetExp',
  'SeqExp',
  'HandleExp',
]);

/**
 * Inference checks an expected type down into tuples, lists and branches, and a
 * constraint made there keeps the provenance of the rule that pushed it
 * (`map size [1, 2, 3]` for the element 1). The trace's clash line names the
 * piece of code that really has the actual type: use it when it lies inside
 * the site.
 */
function refine(
  ctx: ExplainContext,
  c: Constraint,
  provNode: AnyNode,
  s: Site,
  path: readonly string[],
): Site {
  const focus = ctx.clashFocus(c.id);
  const leaf = focus.nodes[focus.nodes.length - 1];
  if (!leaf || leaf.id === s.node.id || !isCode(leaf)) return s;
  if (!ctx.within(leaf.id, s.node.id)) return s;
  // Inside a tuple, list or branch only for the clash itself: a solved constraint is
  // explained at the level of the code that was checked (hd is applied to [1, 2]).
  const atRule = s.node.id === provNode.id || s.role === 'application';
  if (!atRule && !(focus.clash && GROUPING.has(s.node.kind))) return s;
  let role: SiteRole = 'node';
  if (provNode.kind === 'InfixAppExp' && s.node.id === provNode.id) {
    if (leaf.id === provNode.left.id) role = 'left operand';
    else if (leaf.id === provNode.right.id) role = 'right operand';
  }
  return { node: leaf, role, rest: path };
}

function isCode(n: AnyNode): boolean {
  return n.kind.endsWith('Exp') || n.kind.endsWith('Pat');
}

function rawSite(
  ctx: ExplainContext,
  c: Constraint,
  node: AnyNode,
  related: readonly AnyNode[],
  side: Side,
  path: readonly string[],
): Site {
  switch (c.prov.reason) {
    case 'app-arg':
      if (node.kind === 'AppExp')
        return side === 'expected'
          ? site(node.fn, 'function', path)
          : site(node.arg, 'argument', path);
      break;
    case 'app-fn':
      if (node.kind === 'AppExp') {
        if (side === 'actual') return site(node.fn, 'applied', path);
        // expected = argType -> 'r: the argument side lives under arrow.from.
        const first = path[0] ? parseSegment(path[0]) : null;
        if (first?.kind === 'from') return site(node.arg, 'argument', path.slice(1));
        return site(node, 'application', path);
      }
      break;
    case 'infix-operands':
      if (node.kind === 'InfixAppExp') {
        if (side === 'expected') return site(node.op, 'operator', path);
        const k = component(path);
        if (k === '1') return site(node.left, 'left operand', path.slice(1));
        if (k === '2') return site(node.right, 'right operand', path.slice(1));
        return site(node, 'application', path);
      }
      break;
    case 'if-cond':
      if (node.kind === 'IfExp')
        return side === 'expected' ? site(node, 'if', path) : site(node.cond, 'condition', path);
      break;
    case 'if-branches':
      if (node.kind === 'IfExp')
        return side === 'expected'
          ? site(node.then, 'then branch', path)
          : site(node.else, 'else branch', path);
      break;
    case 'list-elems': {
      const first = related[0];
      // An element of a list pattern: related holds the earlier element and the piece of
      // this one that was checked (a component of a tuple element).
      const piece = related[1];
      const elem = piece
        ? [piece, ...ctx.ancestors(piece.id)].find((a) => ctx.parent(a.id)?.kind === 'ListPat')
        : null;
      if (piece && elem && isPatNode(piece) && isPatNode(elem)) {
        if (side === 'actual') return site(piece, 'element', path);
        if (first) return site(first, 'earlier element', [...piecePath(ctx, elem, piece), ...path]);
      }
      if (side === 'expected' && first) return site(first, 'earlier element', path);
      // The list is the one holding the first element (the node may be an enclosing application).
      const holder = first ? ctx.parent(first.id) : null;
      const isList = (n: AnyNode | null): n is AnyNode & { kind: 'ListExp' | 'ListPat' } =>
        n?.kind === 'ListExp' || n?.kind === 'ListPat';
      const list = isList(holder) ? holder : isList(node) ? node : null;
      if (list) {
        const el =
          list.elems.find((e) => sameSpan(e.span, c.prov.span)) ??
          list.elems.find((e) => contains(e.span, c.prov.span));
        return site(el ?? list, 'element', path);
      }
      return site(node, side === 'expected' ? 'earlier element' : 'element', path);
    }
    case 'clause-result': {
      const first = related[0];
      if (side === 'expected' && first) return site(clauseBody(first), 'earlier clause', path);
      return site(clauseBody(node), 'clause', path);
    }
    case 'clause-params': {
      const first = related[0];
      const pick = (n: AnyNode): AnyNode => clauseParam(n, path) ?? n;
      if (side === 'expected' && first) return site(pick(first), 'earlier clause', path);
      return site(pick(node), 'clause', path);
    }
    case 'match-result': {
      const first = related[0];
      if (side === 'expected' && first) return site(ruleExp(first), 'earlier arm', path);
      if (node.kind === 'CaseExp' || node.kind === 'FnExp' || node.kind === 'HandleExp') {
        const r =
          node.rules.find((x) => sameSpan(x.exp.span, c.prov.span)) ??
          node.rules.find((x) => contains(x.exp.span, c.prov.span));
        if (r) return site(r.exp, 'arm', path);
      }
      return site(ruleExp(node), 'arm', path);
    }
    case 'match-pattern': {
      if (node.kind === 'MatchRule') {
        if (side === 'actual') return site(node.pat, 'pattern', path);
        const first = related[0];
        if (first) return site(first.kind === 'MatchRule' ? first.pat : first, 'earlier arm', path);
        const owner = ctx.parent(node.id);
        if (owner?.kind === 'CaseExp') return site(owner.scrutinee, 'scrutinee', path);
        return site(node, 'pattern', path);
      }
      if (node.kind === 'CaseExp')
        return side === 'expected'
          ? site(node.scrutinee, 'scrutinee', path)
          : site(node, 'pattern', path);
      // The node is the pattern itself; related holds an earlier pattern, if any.
      if (side === 'actual') return site(node, 'pattern', path);
      // related holds an earlier pattern, or (the case object against its rules) the scrutinee.
      const first = related[0];
      if (first && first.kind.endsWith('Exp')) return site(first, 'scrutinee', path);
      if (first)
        return site(first.kind === 'MatchRule' ? first.pat : first, 'earlier pattern', path);
      const value = matchedValue(ctx, node, path);
      // Rules typed on their own (as SML/NJ does) give each pattern its type before the
      // case object meets them: then the constraint is about the pattern alone.
      if (value.role === 'scrutinee' && rulesTypedAlone(ctx, value.node))
        return site(node, 'pattern', path);
      return value;
    }
    case 'annotation': {
      if (node.kind === 'AnnotExp')
        return side === 'expected'
          ? site(node.ty, 'annotation', path)
          : site(node.exp, 'annotated', path);
      if (node.kind === 'AnnotPat')
        return side === 'expected'
          ? site(node.ty, 'annotation', path)
          : site(node.pat, 'annotated', path);
      if (node.kind === 'FunClause' && node.resultTy)
        return side === 'expected'
          ? site(node.resultTy, 'annotation', path)
          : site(node.body, 'body', path);
      if (node.kind === 'AsPat' && node.ty)
        return side === 'expected'
          ? site(node.ty, 'annotation', path)
          : site(node.pat, 'annotated', path);
      break;
    }
    case 'fun-result': {
      // A curried fun typed SML/NJ's way (fn x => fn y => case (x, y) of ...): what it
      // returns after its first argument is a function of the others, and a use with
      // fewer arguments (map xs for map f xs) wants something else of it.
      if (node.kind === 'FunClause' && curriedRest(ctx, c, node)) {
        if (side === 'actual') return site(node, 'curried clause', path);
        const use = shortUse(ctx, node);
        if (use) return site(use, 'short use', path);
      }
      if (side === 'actual')
        return site(node.kind === 'FunClause' ? node.body : node, 'body', path);
      const ann = resultAnnotation(ctx, node);
      if (ann) return site(ann, 'annotation', path);
      const owner = bodyOwner(ctx, node);
      if (owner?.kind === 'FnExp') return site(owner, 'fn', path);
      const clause = owner ?? enclosingClause(ctx, node.id);
      return site(clause?.name ?? node, 'function name', path);
    }
    case 'val-binding':
      if (node.kind === 'ValBind') {
        // A pattern that is more than a name is checked against the expression's type:
        // then the expected side is (a part of) the expression, the actual side the pattern.
        const piece = boundPatternPiece(ctx, c);
        if (piece) {
          if (side === 'actual') return site(piece, 'binding pattern', path);
          return site(node.exp, 'bound expression', [...piecePath(ctx, node.pat, piece), ...path]);
        }
        return side === 'expected'
          ? site(node.pat, 'binding pattern', path)
          : site(node.exp, 'bound expression', path);
      }
      break;
    case 'constructor':
      if (node.kind === 'InfixConPat') {
        if (side === 'expected') return site(node.op, 'constructor', path);
        const k = component(path);
        if (k === '1') return site(node.left, 'argument', path.slice(1));
        if (k === '2') return site(node.right, 'argument', path.slice(1));
        return site(node, 'argument', path);
      }
      if (node.kind === 'ConAppPat' || node.kind === 'AppExp') {
        const con = node.kind === 'ConAppPat' ? node.con : node.fn;
        return side === 'expected'
          ? site(con, 'constructor', path)
          : site(node.arg, 'argument', path);
      }
      break;
    case 'raise':
      if (node.kind === 'RaiseExp')
        return side === 'expected' ? site(node, 'node', path) : site(node.exp, 'raised', path);
      break;
    case 'handle':
      if (node.kind === 'HandleExp')
        return side === 'expected' ? site(node.exp, 'handled', path) : site(node, 'handler', path);
      if (node.kind === 'MatchRule')
        return side === 'expected'
          ? site(related[0] ?? ctx.parent(node.id) ?? node, 'handled', path)
          : site(node.exp, 'handler', path);
      // A handler's pattern must match exceptions: the first one is checked against exn,
      // a later one against the first.
      if (isCode(node)) {
        if (side === 'actual') return site(node, 'pattern', path);
        const first = related[0];
        if (first) return site(first, 'earlier pattern', path);
        const handle = [...ctx.ancestors(node.id)].find((a) => a.kind === 'HandleExp');
        return site(handle ?? node, 'node', path);
      }
      break;
    case 'bool-operand':
      if (node.kind === 'AndalsoExp' || node.kind === 'OrelseExp') {
        if (side === 'expected') return site(node, 'node', path);
        return site(
          node.left.span.start === c.prov.span.start ? node.left : node.right,
          'operand',
          path,
        );
      }
      if (node.kind === 'WhileExp')
        return side === 'expected' ? site(node, 'node', path) : site(node.cond, 'condition', path);
      return site(node, side === 'expected' ? 'node' : 'operand', path);
    default:
      break;
  }
  return site(node, 'node', path);
}

/**
 * In `val p = e` where p is more than a name, SML checks p against e's type
 * (inference names the piece of p in the constraint): that piece, or null when
 * the constraint is the other way round (`val x : t = e`: e against x's type).
 */
/**
 * Whether a fun-result constraint at a clause of a curried fun relates what the fun
 * returns after its first argument (a function of the other arguments) rather than its
 * body: inference types a curried fun used in its own declaration that way.
 */
export function curriedRest(ctx: ExplainContext, c: Constraint, clause: FunClause): boolean {
  if (c.kind !== 'equal' || clause.params.length < 2 || clause.body.kind === 'FnExp') return false;
  const a = ctx.finalSubst.apply(c.actual);
  const body = ctx.finalType(clause.body.id);
  return a.tag === 'arrow' && body !== null && !typeEquals(a, body);
}

/** A use of the fun of `clause`, in its own declaration, with fewer arguments than it takes. */
export function shortUse(ctx: ExplainContext, clause: FunClause): Exp | null {
  const bind = ctx.parent(clause.id);
  if (bind?.kind !== 'FunBind') return null;
  const k = clause.params.length;
  let found: Exp | null = null;
  for (const cl of bind.clauses)
    forEachNode(cl.body, (n) => {
      if (found || n.kind !== 'VarExp' || n.name.qualifiers.length > 0) return;
      if (n.name.name !== bind.name.name) return;
      const d = ctx.definitionOf(n);
      if (d.kind !== 'fun' || d.bind.id !== bind.id) return;
      // The application spine around the use: f a b ... with fewer than k arguments.
      let app: AnyNode = n;
      let args = 0;
      for (
        let p = ctx.parent(app.id);
        p?.kind === 'AppExp' && p.fn.id === app.id;
        p = ctx.parent(p.id)
      ) {
        app = p;
        args++;
      }
      if (args > 0 && args < k) found = app as Exp;
    });
  return found;
}

export function boundPatternPiece(ctx: ExplainContext, c: Constraint): Pat | null {
  if (c.prov.reason !== 'val-binding') return null;
  const vb = ctx.node(c.prov.node);
  const p = c.prov.related[0] === undefined ? undefined : ctx.node(c.prov.related[0]);
  if (vb?.kind !== 'ValBind' || !p || !ctx.within(p.id, vb.pat.id)) return null;
  return p as Pat;
}

/**
 * The tuple components and record fields that lead from a pattern to a piece
 * inside it (`tuple.2` for SOME b in (a, SOME b)): the same path leads to the
 * matching part of the value.
 */
function piecePath(ctx: ExplainContext, root: Pat, piece: Pat): string[] {
  const out: string[] = [];
  let cur: AnyNode = piece;
  while (cur.id !== root.id) {
    const p = ctx.parent(cur.id);
    if (!p) return [];
    if (p.kind === 'TuplePat')
      out.unshift(`tuple.${p.elems.findIndex((e) => e.id === cur.id) + 1}`);
    else if (p.kind === 'RecordPat') {
      const f = p.fields.find((x) => x.pat.id === cur.id);
      if (f) out.unshift(`tuple.${f.label.name}`);
    } else if (p.kind !== 'AsPat') return out;
    cur = p;
  }
  return out;
}

/** Narrow a site along the rest of its path: (a, b) with path tuple.2 is b. */
function descend(ctx: ExplainContext, s: Site): Site {
  let cur = s;
  for (;;) {
    const k = component(cur.rest);
    const n = cur.node;
    if (k !== null && (n.kind === 'TupleExp' || n.kind === 'TuplePat')) {
      const el = (n.elems as readonly (Exp | Pat)[])[Number(k) - 1];
      if (!el) return cur;
      cur = { node: el, role: cur.role, rest: cur.rest.slice(1) };
      continue;
    }
    if (k !== null && (n.kind === 'RecordExp' || n.kind === 'RecordPat')) {
      const f = (n.fields as readonly { label: { name: string }; exp?: Exp; pat?: Pat }[]).find(
        (x) => x.label.name === k,
      );
      const sub = f?.exp ?? f?.pat;
      if (!sub) return cur;
      cur = { node: sub, role: cur.role, rest: cur.rest.slice(1) };
      continue;
    }
    // Look through parentheses-free wrappers that keep the type.
    if (n.kind === 'AnnotExp' && cur.rest.length > 0) {
      cur = { node: n.exp, role: cur.role, rest: cur.rest };
      continue;
    }
    void ctx;
    return cur;
  }
}

function clauseBody(n: AnyNode): AnyNode {
  if (n.kind === 'FunClause') return n.body;
  if (n.kind === 'MatchRule') return n.exp;
  return n;
}

function ruleExp(n: AnyNode): AnyNode {
  return n.kind === 'MatchRule' ? n.exp : n;
}

/** For clause-params: pick the k-th curried parameter when the path says which. */
function clauseParam(n: AnyNode, path: readonly string[]): AnyNode | null {
  if (n.kind !== 'FunClause') return null;
  // Curried parameters are nested arrows: p1 -> p2 -> ...; count the arrow.to segments.
  let k = 0;
  for (const seg of path) {
    const s = parseSegment(seg);
    if (s?.kind === 'to') k++;
    else if (s?.kind === 'from') return n.params[k] ?? null;
    else break;
  }
  return n.params.length === 1 ? (n.params[0] ?? null) : null;
}

function enclosingClause(ctx: ExplainContext, id: NodeId) {
  for (const a of ctx.ancestors(id)) if (a.kind === 'FunClause') return a;
  return null;
}

/** The clause or fn whose body `n` is. */
export function bodyOwner(ctx: ExplainContext, n: AnyNode): FunClause | FnExp | null {
  const p = ctx.parent(n.id);
  if (p?.kind === 'FunClause' && p.body.id === n.id) return p;
  if (p?.kind === 'MatchRule' && p.exp.id === n.id) {
    const o = ctx.parent(p.id);
    if (o?.kind === 'FnExp') return o;
  }
  return null;
}

/**
 * The written result type that governs the body `n` of a fun clause: its own
 * (`fun f x : int = ...`) or an earlier clause's.
 */
export function resultAnnotation(ctx: ExplainContext, n: AnyNode): TyExp | null {
  const clause = n.kind === 'FunClause' ? n : bodyOwner(ctx, n);
  if (!clause || clause.kind !== 'FunClause') return null;
  if (clause.resultTy) return clause.resultTy;
  const bind = ctx.parent(clause.id);
  if (bind?.kind !== 'FunBind') return null;
  for (const cl of bind.clauses) {
    if (cl.id === clause.id) break;
    if (cl.resultTy) return cl.resultTy;
  }
  return null;
}

/**
 * True when the rules were typed on their own and only then compared with
 * the case object `n`: a constraint relates `n` to them.
 */
function rulesTypedAlone(ctx: ExplainContext, n: AnyNode): boolean {
  for (const c of ctx.constraints.values())
    if (c.prov.reason === 'match-pattern' && c.prov.related.includes(n.id)) return true;
  return false;
}

/** What a pattern of a case, fn or handle is matched against. */
function matchedValue(ctx: ExplainContext, pat: AnyNode, path: readonly string[]): Site {
  for (const a of ctx.ancestors(pat.id)) {
    if (a.kind !== 'MatchRule') continue;
    const o = ctx.parent(a.id);
    if (o?.kind === 'CaseExp') return site(o.scrutinee, 'scrutinee', path);
    if (o?.kind === 'FnExp') return site(o, 'fn', path);
    // A handler's pattern matches the exception raised, not the value of the body.
    if (o?.kind === 'HandleExp') return site(pat, 'pattern', path);
    break;
  }
  return site(pat, 'scrutinee', path);
}
