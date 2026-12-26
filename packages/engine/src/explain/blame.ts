/**
 * Blame: rank the places in the code that may be the real bug.
 *
 * Method (deterministic, no learning):
 *  1. Candidates. In the declaration with the error, and in the earlier
 *     declarations it uses, each piece of code is replaced by a hole (see
 *     holes.ts), and the fix catalog proposes concrete edits (fixes.ts).
 *  2. Re-check. A candidate "resolves" the error if the edited program has no
 *     error left in the declarations involved and no new error elsewhere.
 *     Only the declarations an edit can matter to are checked again (see
 *     reduce.ts), within a budget for the whole explanation.
 *  3. Locations. Resolving holes are reduced to the smallest ones (a hole on
 *     `5` beats one on `shout 5`); a verified fix keeps its own location.
 *  4. Score. Smaller pieces of code, verified classic fixes, the declaration
 *     where SML/NJ reports the error, and the most recent edit score higher;
 *     written type annotations are trusted and score lower. Scores are
 *     normalized to sum to 1.
 */
import type { AnyNode, NodeId, TopDec } from '../contracts/ast.js';
import type { Constraint, RawClash } from '../contracts/constraints.js';
import type { FixSuggestion, Suspect } from '../contracts/diagnostics.js';
import type { Span } from '../contracts/span.js';
import type { Type } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import type { ExplainContext } from './context.js';
import { aType, excerpt, ordinal, show, typePlural } from './english.js';
import { slotOf } from './slot.js';
import type { SideEvidence } from './evidence.js';
import {
  annotationFixes,
  applicationFixes,
  conversions,
  fnArgumentFixes,
  operatorFixes,
  patternFixes,
  preview,
  variableFixes,
  type FixCandidate,
} from './fixes.js';
import { holeCandidates, isExp, isPat, type Candidate, type Location } from './holes.js';
import { applyEdits, mapSpan, type Recheck, type RecheckResult } from './recheck.js';
import { Reducer } from './reduce.js';
import type { TypeNamer } from '../types/print.js';

export interface BlameInput {
  readonly clash: RawClash;
  readonly constraint: Constraint | undefined;
  readonly expected: SideEvidence | null;
  readonly actual: SideEvidence | null;
  /** Where the error is reported (the constraint's span). */
  readonly span: Span;
}

export interface BlameOptions {
  readonly recheck: Recheck;
  /** Where the student last typed, if known: the bug is often there. */
  readonly lastEdit?: Span | null;
  /** Upper bound on re-checks per clash (keeps the website responsive). */
  readonly budget?: number;
  /** What is left for the whole explanation, shared by its clashes. */
  readonly spend?: Spend;
}

/** Re-checks left for a whole explanation, and the time it should be done by. */
export interface Spend {
  rechecks: number;
  readonly deadline: number;
}

/** Whether a budget for the whole explanation is used up. */
export function spent(s: Spend | undefined): boolean {
  return !!s && (s.rechecks <= 0 || Date.now() > s.deadline);
}

export interface BlameResult {
  readonly suspects: Suspect[];
  readonly fixes: FixSuggestion[];
}

interface Evaluated {
  readonly cand: Candidate;
  readonly resolves: boolean;
}

interface Scored {
  loc: Location;
  raw: number;
  fixes: FixCandidate[];
  kinds: Set<string>;
  elsewhere: boolean;
}

const DEFAULT_BUDGET = 400;

const TYEXP_KINDS = new Set(['TyVarExp', 'TyConExp', 'TupleTyExp', 'RecordTyExp', 'ArrowTyExp']);

const contains = (a: Span, b: Span) => a.start <= b.start && b.end <= a.end;
const sameSpan = (a: Span, b: Span) => a.start === b.start && a.end === b.end;

export function blame(
  ctx: ExplainContext,
  namer: TypeNamer,
  input: BlameInput,
  opts: BlameOptions,
): BlameResult {
  const decl = ctx.topDecOf(input.constraint?.prov.node ?? 0) ?? topDecAt(ctx, input.span);
  if (!decl) return { suspects: [], fixes: [] };
  const focus = [decl, ...referencedDeclarations(ctx, decl)].slice(0, 4);

  const recheck = remembered(ctx, opts.recheck, opts.spend);
  const judge = makeJudge(ctx, focus, input.span);
  const plan = planner(ctx, focus);

  // Round 1: holes everywhere in the focus, and catalog fixes at the clash.
  const budget = Math.min(opts.budget ?? DEFAULT_BUDGET, opts.spend?.rechecks ?? Infinity);
  const round1: Candidate[] = [];
  for (const d of focus) round1.push(...holeCandidates(ctx, d));
  round1.push(...siteFixes(ctx, input));
  const evaluated = evaluate(ctx, recheck, plan, dedupe(round1).slice(0, budget), judge);

  // Round 2: conversions and swaps at the smallest resolving holes.
  const firstLocs = minimalHoles(evaluated);
  const round2: Candidate[] = [];
  for (const l of firstLocs) round2.push(...locationFixes(ctx, l, input));
  const seen = new Set(evaluated.map((e) => key(e.cand)));
  const fresh = dedupe(round2).filter((c) => !seen.has(key(c)));
  const evaluated2 = evaluate(
    ctx,
    recheck,
    plan,
    fresh.slice(0, Math.max(0, budget - evaluated.length)),
    judge,
  );
  const all = [...evaluated, ...evaluated2];

  return rank(ctx, namer, input, decl, all, opts);
}

/**
 * Re-checks remembered for the whole explanation run: the clashes of one program try
 * many of the same edits (two errors in one function share its holes).
 */
const memos = new WeakMap<ExplainContext, WeakMap<Recheck, Map<string, RecheckResult>>>();

function remembered(ctx: ExplainContext, recheck: Recheck, spend?: Spend): Recheck {
  let byRecheck = memos.get(ctx);
  if (!byRecheck) memos.set(ctx, (byRecheck = new WeakMap()));
  let memo = byRecheck.get(recheck);
  if (!memo) byRecheck.set(recheck, (memo = new Map()));
  const m = memo;
  return {
    checkAll(sources) {
      const todo = [...new Set(sources.filter((s) => !m.has(s)))];
      if (todo.length > 0) recheck.checkAll(todo).forEach((r, i) => m.set(todo[i]!, r));
      // Only the programs really checked count against the budget.
      if (spend) spend.rechecks -= todo.length;
      return sources.map((s) => m.get(s)!);
    },
  };
}

const reducers = new WeakMap<ExplainContext, Reducer>();

/**
 * A candidate's re-check: the edited program and the original, both cut down
 * to the declarations the edit can matter to (and the focus), so their errors
 * compare like for like.
 */
interface Plan {
  readonly edited: string;
  readonly original: string;
  /** Maps a span of `edited` back to the whole edited program. */
  readonly back: (s: Span) => Span;
}

function planner(ctx: ExplainContext, focus: readonly TopDec[]): (c: Candidate) => Plan {
  let reducer = reducers.get(ctx);
  if (!reducer) reducers.set(ctx, (reducer = new Reducer(ctx)));
  const r = reducer;
  const wanted = focus.map((d) => r.indexOf(d)).filter((i) => i >= 0);
  const all = ctx.program.decs.map((_d, i) => i);
  return (c) => {
    const edited = c.edits.map((e) => r.indexAt(e.span.start));
    const keep = r.keep(edited.includes(-1) ? all : edited, wanted);
    const cut = r.cut(keep, c.edits);
    return { original: r.cut(keep, []).text, edited: cut.text, back: cut.back };
  };
}

function topDecAt(ctx: ExplainContext, s: Span): TopDec | null {
  return ctx.program.decs.find((d) => d.span.start <= s.start && s.end <= d.span.end) ?? null;
}

/** Earlier top-level declarations whose names the declaration uses (user functions and values). */
function referencedDeclarations(ctx: ExplainContext, decl: TopDec): TopDec[] {
  const out: TopDec[] = [];
  forEachNode(decl, (n) => {
    if (n.kind !== 'VarExp') return;
    const def = ctx.definitionOf(n);
    const defNode = def.kind === 'fun' ? def.bind : def.kind === 'pat' ? def.pat : null;
    if (!defNode) return;
    const d = ctx.topDecOf(defNode.id);
    if (d && d.id !== decl.id && !out.includes(d)) out.push(d);
  });
  // Most recent first: the closest definitions matter most.
  return out.sort((a, b) => b.span.start - a.span.start);
}

type Judge = (cand: Candidate, r: RecheckResult, before: RecheckResult) => boolean;

/**
 * The error is resolved by an edit when, in the edited program, the
 * declarations involved have no errors, and the program has fewer errors
 * than before (`before`: the same declarations, unedited).
 */
function makeJudge(ctx: ExplainContext, focus: readonly TopDec[], errSpan: Span): Judge {
  return (cand, r, before) => {
    if (r.errors.length >= Math.max(before.errors.length, 1)) return false;
    const regions: Span[] = [];
    for (const d of focus) {
      const touched = cand.edits.some((e) => contains(d.span, e.span)) || contains(d.span, errSpan);
      if (!touched) continue;
      const m = mapSpan(d.span, cand.edits);
      if (m) regions.push(m);
    }
    return !r.errors.some((e) =>
      regions.some((g) => e.start < g.end && g.start < e.end + (e.end === e.start ? 1 : 0)),
    );
  };
  void ctx;
}

function key(c: Candidate): string {
  return c.edits.map((e) => `${e.span.start}:${e.span.end}:${e.newText}`).join('|');
}

function dedupe(cs: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const c of cs) {
    const k = key(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/**
 * Re-check the candidates, from the outside in. A hole on an expression E makes the
 * program at least as easy to type as any other edit inside E: whatever type the edited
 * code has, the hole can have too. So when the hole on E leaves an error, no edit inside
 * E resolves it, and those candidates are not re-checked. Holes are tried level by level,
 * going inside only the holes that resolve; the result is the same as re-checking every
 * candidate.
 *
 * The exception is a val's right-hand side outside any fn: a hole there (a raise) is not
 * a value, so the val is not generalized, while the code it replaced may have been. Holes
 * there never rule out what is inside them.
 */
function evaluate(
  ctx: ExplainContext,
  recheck: Recheck,
  plan: (c: Candidate) => Plan,
  cands: readonly Candidate[],
  judge: Judge,
): Evaluated[] {
  const resolves = new Map<Candidate, boolean>();
  const failed: Span[] = [];
  const ruledOut = (c: Candidate) => failed.some((f) => c.edits.every((e) => contains(f, e.span)));
  const run = (batch: readonly Candidate[]) => {
    if (batch.length === 0) return;
    const plans = batch.map(plan);
    const results = recheck.checkAll([
      ...plans.map((p) => p.edited),
      ...plans.map((p) => p.original),
    ]);
    batch.forEach((c, i) => {
      const r = { errors: results[i]!.errors.map(plans[i]!.back) };
      resolves.set(c, judge(c, r, results[batch.length + i]!));
    });
  };
  const strictlyIn = (a: Span, b: Span) => contains(b, a) && !sameSpan(a, b);

  let pending = cands.filter((c) => c.kind === 'hole' && isExpNode(ctx, c.loc.node));
  while (pending.length > 0) {
    const live: Candidate[] = [];
    for (const c of pending)
      if (ruledOut(c)) resolves.set(c, false);
      else live.push(c);
    const level = live.filter((c) => !live.some((o) => strictlyIn(c.loc.span, o.loc.span)));
    run(level);
    for (const c of level)
      if (!resolves.get(c) && !valueLevel(ctx, c.loc.node)) failed.push(c.loc.span);
    pending = live.filter((c) => !resolves.has(c));
  }
  const rest: Candidate[] = [];
  for (const c of cands) {
    if (resolves.has(c)) continue;
    if (ruledOut(c)) resolves.set(c, false);
    else rest.push(c);
  }
  run(rest);
  return cands.map((cand) => ({ cand, resolves: resolves.get(cand)! }));
}

function isExpNode(ctx: ExplainContext, id: NodeId): boolean {
  const n = ctx.node(id);
  return !!n && isExp(n);
}

/**
 * Code a val's generalization may depend on: in its right-hand side, outside any fn,
 * under only what can be a value (tuples, lists, records, annotations, constructors).
 * Under a case, an if or a call the right-hand side is not a value anyway.
 */
function valueLevel(ctx: ExplainContext, id: NodeId): boolean {
  let child = ctx.node(id);
  for (const a of ctx.ancestors(id)) {
    switch (a.kind) {
      case 'FnExp':
      case 'FunClause':
        return false;
      case 'ValBind':
        return true;
      case 'AppExp': {
        let fn = a.fn;
        while (fn.kind === 'AnnotExp') fn = fn.exp;
        const con = fn.kind === 'VarExp' && ctx.isConstructorName(fn.name.name);
        if (!con && child?.id !== a.fn.id) return false;
        break;
      }
      case 'InfixAppExp':
        if (!ctx.isConstructorName(a.op.name)) return false;
        break;
      default:
        if (isExp(a) && !['TupleExp', 'ListExp', 'RecordExp', 'AnnotExp'].includes(a.kind))
          return false;
    }
    child = a;
  }
  return true;
}

/** Resolving hole locations with no resolving hole strictly inside them. */
function minimalHoles(ev: readonly Evaluated[]): Location[] {
  const locs = ev.filter((e) => e.resolves && e.cand.kind !== 'fix').map((e) => e.cand.loc);
  return locs.filter(
    (l) => !locs.some((m) => m !== l && contains(l.span, m.span) && !sameSpan(l.span, m.span)),
  );
}

/** Catalog fixes at the sites of the conflict. */
function siteFixes(ctx: ExplainContext, input: BlameInput): FixCandidate[] {
  const out: FixCandidate[] = [];
  const { expected: E, actual: A, constraint: c } = input;
  if (E && A) {
    if (isExp(A.site.node) && !(A.site.role === 'function'))
      out.push(...conversions(ctx, A.site.node, A.type, E.type));
    if (isExp(E.site.node) && E.site.role !== 'function' && E.site.role !== 'operator')
      out.push(...conversions(ctx, E.site.node, E.type, A.type));
    if (E.site.role === 'annotation')
      out.push(...annotationFixes(ctx, E.site.node, A.type, show(A.type)));
  }
  const node = c ? ctx.node(c.prov.node) : errorNode(ctx, input.span);
  // A tuple with the wrong number of components passed to a function (or constructor).
  if (input.clash.kind === 'record-fields' && c?.kind === 'equal' && node?.kind === 'AppExp') {
    const sub = ctx.substAt(c.id);
    const want = ctx.finalSubst.apply(sub.apply(c.expected));
    const got = ctx.finalSubst.apply(sub.apply(c.actual));
    if (node.arg.kind === 'TupleExp') out.push(...conversions(ctx, node.arg, got, want));
  }
  if (node?.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, node));
  if (node?.kind === 'AppExp') out.push(...applicationFixes(ctx, node));
  // An application or operator just around the conflict.
  if (node) {
    const p = ctx.parent(node.id);
    if (p?.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, p));
    if (p?.kind === 'AppExp' && node.kind !== 'AppExp') out.push(...applicationFixes(ctx, p));
  }
  if (node) out.push(...fnArgumentFixes(ctx, node));
  for (const s of [E, A]) {
    if (s?.site.node.kind === 'VarExp') out.push(...variableFixes(ctx, s.site.node));
    if (s?.site.node.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, s.site.node));
    if (s?.site.node.kind === 'AppExp') out.push(...applicationFixes(ctx, s.site.node));
  }
  return out;
}

/**
 * Without a constraint (an error located by another checker), the
 * application or infix expression the error span covers.
 */
function errorNode(ctx: ExplainContext, span: Span): AnyNode | undefined {
  let best: AnyNode | undefined;
  for (const n of ctx.nodes.values()) {
    if (n.kind !== 'AppExp' && n.kind !== 'InfixAppExp') continue;
    if (!contains(span, n.span)) continue;
    if (!best || contains(n.span, best.span)) best = n;
  }
  return best;
}

/** Catalog fixes at a location found by the hole search. */
function locationFixes(ctx: ExplainContext, l: Location, input: BlameInput): FixCandidate[] {
  const n = ctx.node(l.node);
  if (!n) return [];
  const out: FixCandidate[] = [];
  const { expected: E, actual: A } = input;
  if (isExp(n)) {
    const t = ctx.finalType(n.id);
    if (E && A) {
      // Assume the value here is right but has the other side's type: convert it.
      out.push(...conversions(ctx, n, A.type, E.type), ...conversions(ctx, n, E.type, A.type));
      if (t) {
        out.push(...conversions(ctx, n, t, E.type), ...conversions(ctx, n, t, A.type));
      }
    }
    if (n.kind === 'VarExp') out.push(...variableFixes(ctx, n));
    if (n.kind === 'FnExp') out.push(...fnArgumentFixes(ctx, n));
    if (n.kind === 'AppExp') out.push(...applicationFixes(ctx, n));
    if (n.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, n));
    const p = ctx.parent(n.id);
    if (p?.kind === 'AppExp') out.push(...applicationFixes(ctx, p));
    if (p?.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, p));
  } else if (isPat(n)) {
    out.push(...patternFixes(ctx, n));
  } else if (n.kind === 'FunClause' || n.kind === 'MatchRule') {
    // A whole clause disagrees: try the usual pattern mistakes in it.
    const pats = n.kind === 'FunClause' ? n.params : [n.pat];
    for (const p of pats)
      forEachNode(p, (q) => {
        if (isPat(q)) out.push(...patternFixes(ctx, q));
      });
  } else if (n.kind === 'LongId') {
    const p = ctx.parent(n.id);
    if (p?.kind === 'InfixAppExp') out.push(...operatorFixes(ctx, p));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/** Number of expression and pattern nodes under a node: a measure of how much code a suspect covers. */
function size(ctx: ExplainContext, l: Location): number {
  const n = ctx.node(l.node);
  if (!n) return 1;
  let k = 0;
  forEachNode(n, (m) => {
    if (m.kind !== 'LongId' && m.kind !== 'Ident') k++;
  });
  // Multi-node locations (swapped arguments): count the text instead.
  if (!sameSpan(n.span, l.span)) return Math.max(1, Math.round((l.span.end - l.span.start) / 4));
  return Math.max(1, k);
}

/**
 * The place a fix really changes: the edits with the text they keep removed
 * (`xs :: x` -> `xs @ [x]` changes `:: x`), snapped to the smallest node
 * around it, or to the run of sibling nodes it touches (swapped arguments).
 */
export function refineLocation(ctx: ExplainContext, f: Candidate): Location {
  const src = ctx.input.source;
  let lo = Infinity;
  let hi = -Infinity;
  let inserted = '';
  for (const e of f.edits) {
    const old = src.slice(e.span.start, e.span.end);
    const neu = e.newText;
    let p = 0;
    while (p < old.length && p < neu.length && old[p] === neu[p]) p++;
    let q = 0;
    while (
      q < old.length - p &&
      q < neu.length - p &&
      old[old.length - 1 - q] === neu[neu.length - 1 - q]
    )
      q++;
    lo = Math.min(lo, e.span.start + p);
    hi = Math.max(hi, e.span.end - q);
    inserted += neu.slice(p, neu.length - q);
  }
  if (!Number.isFinite(lo)) return f.loc;
  // Words added around the code (x mod 2 -> x mod 2 = 0) are about the whole of it.
  if (hi <= lo && f.edits.length === 1 && /^\s|\s$/.test(inserted)) return f.loc;
  if (hi <= lo) {
    // A pure insertion: it belongs to the token it extends (3 -> 3.0, x -> ~x).
    hi = lo;
    if (lo > 0 && /[\w'.]/.test(src[lo - 1]!)) lo--;
    else if (/[\w'.]/.test(src[hi] ?? ' ')) hi++;
  }
  // Do not cut a token in half: grow to word boundaries.
  while (lo > 0 && /[\w'.]/.test(src[lo - 1]!) && /[\w'.]/.test(src[lo] ?? ' ')) lo--;
  while (hi < src.length && /[\w'.]/.test(src[hi]!) && hi > 0 && /[\w'.]/.test(src[hi - 1]!)) hi++;
  const region: Span = { start: lo, end: Math.max(lo, hi) };
  let best: AnyNode | null = null;
  for (const n of ctx.nodes.values()) {
    if (n.kind === 'Program' || n.kind === 'TopDec' || n.kind === 'Ident') continue;
    const inside =
      region.start === region.end
        ? n.span.start <= region.start && region.start < n.span.end
        : contains(n.span, region);
    if (!inside) continue;
    if (!best || contains(best.span, n.span)) best = n;
  }
  if (!best) return f.loc;
  if (best.kind === 'LongId') {
    // A name inside an expression: blame the expression (the VarExp) unless it is an operator.
    const p = ctx.parent(best.id);
    if (p && p.kind === 'VarExp') best = p;
  }
  if (best.kind === 'MatchRule') {
    // The only rule of a fn: the fn itself (fn x => ..., not x => ...).
    const p = ctx.parent(best.id);
    if (p?.kind === 'FnExp' && p.rules.length === 1) best = p;
  }
  // Several children touched: keep just their run (for f a b, the children are f, a and b).
  const children: AnyNode[] = [];
  if (best.kind === 'AppExp') {
    let cur: AnyNode = best;
    while (cur.kind === 'AppExp') {
      children.unshift(cur.arg);
      cur = cur.fn;
    }
    children.unshift(cur);
  } else
    forEachNode(best, (n, parent) => {
      if (parent?.id === best!.id && n.kind !== 'LongId' && n.kind !== 'Ident') children.push(n);
    });
  const kids = children.filter((n) => n.span.start < region.end && region.start < n.span.end);
  // All the parts touched: the edit is about the whole node ([1, 2] -> [[1, 2]], or
  // SOME (n * 2) -> valOf (SOME (n * 2))), not a run inside it.
  const wholeGroup = kids.length === children.length;
  if (kids.length >= 2 && region.start !== region.end && !wholeGroup) {
    const start = Math.min(...kids.map((k) => k.span.start));
    const end = Math.max(...kids.map((k) => k.span.end));
    if (start > best.span.start || end < best.span.end)
      return { node: best.id, span: { start, end } };
  }
  return { node: best.id, span: best.span };
}

/** A use of a Basis value or operator (+, ^, foldl, List.filter, ...). */
function isBasisName(ctx: ExplainContext, id: NodeId): boolean {
  const n = ctx.node(id);
  if (n?.kind === 'VarExp') return ctx.definitionOf(n).kind === 'basis';
  if (n?.kind === 'LongId') {
    const p = ctx.parent(n.id);
    if (p?.kind === 'InfixAppExp' && p.op.id === n.id)
      return (
        ctx.definitionOf({ kind: 'VarExp', id: -1, span: n.span, name: n, opPrefixed: false })
          .kind === 'basis'
      );
  }
  return false;
}

function isAnnotation(ctx: ExplainContext, id: NodeId): boolean {
  const n = ctx.node(id);
  return !!n && TYEXP_KINDS.has(n.kind);
}

/** Lift a location inside another declaration to the clause body that contains it. */
function lift(ctx: ExplainContext, l: Location, decl: TopDec): Location {
  const d = ctx.topDecOf(l.node);
  if (!d || d.id === decl.id) return l;
  for (const a of ctx.ancestors(l.node)) {
    if (a.kind === 'FunClause') return { node: a.body.id, span: a.body.span };
    if (a.kind === 'ValBind') return { node: a.exp.id, span: a.exp.span };
  }
  return l;
}

function rank(
  ctx: ExplainContext,
  namer: TypeNamer,
  input: BlameInput,
  decl: TopDec,
  all: readonly Evaluated[],
  opts: BlameOptions,
): BlameResult {
  const resolving = all.filter((e) => e.resolves);
  const holes = minimalHoles(resolving);
  const fixes = resolving
    .filter((e): e is Evaluated & { cand: FixCandidate } => e.cand.kind === 'fix')
    .map((e) => e.cand);

  const byKey = new Map<string, Scored>();
  const add = (l0: Location, kind: string, f?: FixCandidate) => {
    // Only hole locations are lifted to their clause body; a fix keeps its exact place.
    const l = f ? l0 : lift(ctx, l0, decl);
    const k = `${l.span.start}:${l.span.end}`;
    let s = byKey.get(k);
    if (!s) {
      s = {
        loc: l,
        raw: 0,
        fixes: [],
        kinds: new Set(),
        elsewhere: ctx.topDecOf(l.node)?.id !== decl.id,
      };
      byKey.set(k, s);
    }
    s.kinds.add(kind);
    if (f) s.fixes.push(f);
  };
  for (const h of holes) {
    // A use of a user function in function position is covered by its definition.
    const n = ctx.node(h.node);
    if (n?.kind === 'VarExp' && isCalled(ctx, n.id)) {
      const def = ctx.definitionOf(n);
      if (def.kind === 'fun' && ctx.topDecOf(def.bind.id)?.id !== decl.id) continue;
    }
    add(h, 'hole');
  }
  for (const f of fixes) add(refineLocation(ctx, f), 'fix', f);

  // A location that strictly contains another one is dropped unless it carries its own fix.
  let entries = [...byKey.values()];
  entries = entries.filter(
    (s) =>
      s.fixes.length > 0 ||
      !entries.some(
        (o) => o !== s && contains(s.loc.span, o.loc.span) && !sameSpan(s.loc.span, o.loc.span),
      ),
  );
  // A hole-only location strictly inside a fixed one merges into it.
  entries = entries.filter(
    (s) =>
      s.fixes.length > 0 ||
      !entries.some(
        (o) => o !== s && o.fixes.length > 0 && contains(o.loc.span, s.loc.span) && !s.elsewhere,
      ),
  );

  // Where the error is: the reported code, or the body or pattern of a fn the headline names.
  const at = input.actual?.site;
  const near =
    at && (at.role === 'fn result' || at.role === 'fn parameter') ? at.node.span : input.span;
  for (const s of entries) {
    // A stand-in value only says "something of the other type goes here": it weighs like a weak fix.
    const best = Math.max(
      -1,
      ...s.fixes.map((f) => (f.placeholder ? Math.min(f.priority, 0) : f.priority)),
    );
    let raw = 1 / (1 + 0.1 * size(ctx, s.loc));
    raw *= s.elsewhere ? 1 : 1.5;
    raw *= best === 2 ? 2.5 : best === 1 ? 1.5 : best === 0 ? 1.1 : 1;
    if (isAnnotation(ctx, s.loc.node)) raw *= 0.3;
    // The Basis has fixed, well-known types: its names are blamed only with a fix to show.
    if (best < 0 && isBasisName(ctx, s.loc.node)) raw *= 0.6;
    // Near where the error is reported.
    if (contains(near, s.loc.span)) raw *= 1.3;
    if (
      opts.lastEdit &&
      s.loc.span.start < opts.lastEdit.end &&
      opts.lastEdit.start < s.loc.span.end
    )
      raw *= 2;
    s.raw = raw;
  }
  entries.sort((a, b) => b.raw - a.raw || a.loc.span.start - b.loc.span.start);
  entries = entries.slice(0, 5);
  const sum = entries.reduce((x, s) => x + s.raw, 0) || 1;

  const suspects: Suspect[] = entries.map((s) => ({
    node: s.loc.node,
    span: s.loc.span,
    score: Math.round((s.raw / sum) * 100) / 100,
    rationale: rationale(ctx, namer, input, s),
  }));

  // Fixes: the best fix of each leading suspect in rank order, then their next best ones,
  // so one suspect's variants never hide the fix of another one ranked about as high
  // (x @ xs: [x] @ xs and x :: xs). Then, while there are fewer than two, the best fix
  // of each later suspect, so there is a choice. A fix that throws away the student's
  // data (x @ xs -> xs @ xs) only when nothing else works.
  const offered = (s: Scored) =>
    s.fixes.filter((f) => !f.placeholder).sort((a, b) => b.priority - a.priority);
  const lists = entries.map(offered);
  const better = lists.some((l) => l.some((f) => !f.discards));
  const usable = lists.map((l) => (better ? l.filter((f) => !f.discards) : l));
  const lead = usable.findIndex((l) => l.length > 0);
  const close = (i: number) => i >= lead && entries[i]!.raw >= (2 / 3) * entries[lead]!.raw;
  const chosen: { f: FixCandidate; suspect: number }[] = [];
  if (lead >= 0) {
    for (let round = 0; chosen.length < 3; round++) {
      const before = chosen.length;
      usable.forEach((l, i) => {
        const f = l[round];
        if (f && close(i) && chosen.length < 3) chosen.push({ f, suspect: i });
      });
      if (chosen.length === before) break;
    }
    if (chosen.length < 2)
      usable.forEach((l, i) => {
        if (!close(i) && i > lead && l[0] && chosen.length < 3)
          chosen.push({ f: l[0], suspect: i });
      });
  }
  const top = suspects[0];
  const suggestions: FixSuggestion[] = chosen.map(({ f, suspect }, i) => ({
    title: `${f.action}: ${preview(ctx, f)}`,
    edits: f.edits.map((e) => ({ span: e.span, newText: e.newText })),
    verified: true,
    confidence:
      i === 0 && f.priority === 2 && !f.discards && suspect === 0 && top && top.score >= 0.5
        ? 'likely'
        : 'possible',
    suspect,
    action: f.action,
  }));
  return { suspects, fixes: suggestions };
}

function isClauseBody(ctx: ExplainContext, id: NodeId): boolean {
  const p = ctx.parent(id);
  return (
    (p?.kind === 'FunClause' && p.body.id === id) || (p?.kind === 'ValBind' && p.exp.id === id)
  );
}

function isCalled(ctx: ExplainContext, id: NodeId): boolean {
  const p = ctx.parent(id);
  return p?.kind === 'AppExp' && p.fn.id === id;
}

/** Why this place may be the bug, in one sentence. */
function rationale(ctx: ExplainContext, namer: TypeNamer, input: BlameInput, s: Scored): string {
  const n = ctx.node(s.loc.node);
  const { expected: E, actual: A, constraint: c } = input;
  const text =
    n && sameSpan(n.span, s.loc.span)
      ? excerpt(ctx.text(n.id))
      : excerpt(ctx.file.slice(s.loc.span));
  const app = c ? ctx.node(c.prov.node) : undefined;
  const slot = slotOf(ctx, c, E, A);
  // The best fix the suspect offers (the one listed first under it).
  const fix = s.fixes
    .filter(
      (f) => !f.placeholder && !(f.discards && s.fixes.some((g) => !g.placeholder && !g.discards)),
    )
    .sort((a, b) => b.priority - a.priority)[0];
  if (E && A && app?.kind === 'AppExp' && c?.prov.reason === 'app-fn' && n?.id === app.fn.id) {
    const t = ctx.finalType(app.fn.id);
    return `${text} is ${t ? aType(t, namer) : 'not a function'}, not a function, but it is applied to ${excerpt(ctx.text(app.arg.id), 25)}.`;
  }
  if (E && A && app?.kind === 'AppExp' && c?.prov.reason === 'app-arg') {
    const fn = excerpt(ctx.text(app.fn.id), 25);
    // The headline's types: the whole argument (or tuple component), not just the clashing part.
    const eT = slot?.expected ?? E.type;
    const aT = slot?.actual ?? A.type;
    if (n && (n.id === slot?.node.id || (!slot && n.id === A.site.node.id))) {
      const def = app.fn.kind === 'VarExp' ? ctx.definitionOf(app.fn) : null;
      const user = def?.kind === 'fun';
      if (slot?.fn)
        return slot.fn.part === 'result'
          ? `This fn returns ${text}, which is ${aType(aT, namer)}, but ${fn} needs it to return ${aType(eT, namer)}.`
          : `This fn takes ${text}, which is ${aType(aT, namer)}, but ${fn} needs it to take ${aType(eT, namer)}.`;
      if (slot?.component)
        return `The ${ordinal(slot.component)} component ${text} is ${aType(aT, namer)}, but ${fn} needs ${aType(eT, namer)} there.`;
      return user
        ? `The argument ${text} is ${aType(aT, namer)}, but ${fn} was written for ${typePlural(eT, namer)}.`
        : `The argument ${text} is ${aType(aT, namer)}, but ${fn} takes ${aType(eT, namer)}.`;
    }
    if (s.elsewhere) {
      const where = isClauseBody(ctx, s.loc.node)
        ? `its body ${text}`
        : `${text} in ${excerpt(ctx.text(ctx.parent(s.loc.node)?.id ?? s.loc.node))} (line ${ctx.line(s.loc.span)})`;
      if (slot?.component)
        return `If the ${ordinal(slot.component)} component of ${fn}'s argument was meant to be ${aType(aT, namer)}, ${where} is what makes it ${aType(eT, namer)}.`;
      return `If ${fn} was meant to take ${aType(aT, namer)}, ${where} is what makes it take ${aType(eT, namer)}.`;
    }
  }
  // The fix itself is listed with this suspect (and was re-checked), so the action says it all.
  // An action that names no code ("Add parentheses") shows where.
  if (fix)
    return fix.action === 'Add parentheses'
      ? `${fix.action}: ${preview(ctx, fix)}.`
      : `${fix.action}.`;
  const stand = s.fixes.find((f) => f.placeholder);
  if (stand?.placeholder) return stand.placeholder;
  if (n && TYEXP_KINDS.has(n.kind))
    return `The written type ${text} may be wrong; without it the code type checks.`;
  if (n && (n.kind === 'FunClause' || n.kind === 'MatchRule'))
    return `This ${n.kind === 'FunClause' ? 'clause' : 'arm'} disagrees with the others; without it the rest type checks.`;
  if (s.elsewhere)
    return `${text} (line ${ctx.line(s.loc.span)}) decides the type that conflicts here.`;
  const t = n ? ctx.finalType(n.id) : null;
  const what = t ? ` (here ${aType(t as Type, namer)})` : '';
  return `The rest of the code type checks without ${text}${what}.`;
}

export type { AnyNode };
