/**
 * Counterfactual edits for blame: "if this piece of code could have any type,
 * would the error go away?" Each candidate replaces one piece of code by a
 * hole: an expression of every type (`raise Fail ""`), a wildcard pattern,
 * the operator of an infix expression by an unknown function, a whole clause
 * removed, an annotation removed. The pieces whose hole makes the program
 * type check are the places the bug can be.
 */
import type { AnyNode, Exp, NodeId, Pat, TopDec } from '../contracts/ast.js';
import type { Span } from '../contracts/span.js';
import { forEachNode } from '../ast/nodes.js';
import type { ExplainContext } from './context.js';
import type { TextEditLike } from './recheck.js';

export const HOLE = '(raise Fail "")';

export type CandidateKind = 'hole' | 'operator' | 'delete-clause' | 'drop-annotation' | 'fix';

export interface Location {
  readonly node: NodeId;
  readonly span: Span;
}

export interface Candidate {
  readonly kind: CandidateKind;
  readonly edits: readonly TextEditLike[];
  readonly loc: Location;
}

const EXP_KINDS = new Set([
  'ConstExp',
  'VarExp',
  'RecordExp',
  'TupleExp',
  'ListExp',
  'SelectorExp',
  'SeqExp',
  'LetExp',
  'AppExp',
  'InfixAppExp',
  'AnnotExp',
  'AndalsoExp',
  'OrelseExp',
  'HandleExp',
  'RaiseExp',
  'IfExp',
  'WhileExp',
  'CaseExp',
  'FnExp',
]);
const PAT_KINDS = new Set([
  'WildPat',
  'ConstPat',
  'VarPat',
  'RecordPat',
  'TuplePat',
  'ListPat',
  'ConAppPat',
  'InfixConPat',
  'AnnotPat',
  'AsPat',
]);

export function isExp(n: AnyNode): n is Exp {
  return EXP_KINDS.has(n.kind);
}

export function isPat(n: AnyNode): n is Pat {
  return PAT_KINDS.has(n.kind);
}

const loc = (n: AnyNode): Location => ({ node: n.id, span: n.span });

/** Every hole-style candidate inside one top-level declaration. */
export function holeCandidates(ctx: ExplainContext, dec: TopDec): Candidate[] {
  const out: Candidate[] = [];
  const usedNames = new Set<string>();
  forEachNode(dec, (n) => {
    if (n.kind === 'VarExp' && n.name.qualifiers.length === 0) usedNames.add(n.name.name);
  });
  forEachNode(dec, (n, parent) => {
    if (isExp(n)) {
      // The function in a `fun` clause or a val's whole right-hand side are fine to hole too.
      out.push({ kind: 'hole', edits: [{ span: n.span, newText: HOLE }], loc: loc(n) });
      if (n.kind === 'InfixAppExp') {
        const text = `(${HOLE} (${ctx.text(n.left.id)}, ${ctx.text(n.right.id)}))`;
        out.push({ kind: 'operator', edits: [{ span: n.span, newText: text }], loc: loc(n.op) });
      }
      if (n.kind === 'AnnotExp')
        out.push({
          kind: 'drop-annotation',
          edits: [{ span: n.span, newText: ctx.text(n.exp.id) }],
          loc: loc(n.ty),
        });
      if (
        (n.kind === 'CaseExp' || n.kind === 'FnExp' || n.kind === 'HandleExp') &&
        n.rules.length >= 2
      )
        n.rules.forEach((r, i) =>
          out.push({ kind: 'delete-clause', edits: [deleteItem(n.rules, i)], loc: loc(r) }),
        );
      return;
    }
    if (isPat(n)) {
      const hole = patternHole(ctx, n, usedNames, parent);
      if (hole !== null)
        out.push({ kind: 'hole', edits: [{ span: n.span, newText: hole }], loc: loc(n) });
      if (n.kind === 'AnnotPat')
        out.push({
          kind: 'drop-annotation',
          edits: [{ span: n.span, newText: ctx.text(n.pat.id) }],
          loc: loc(n.ty),
        });
      return;
    }
    if (n.kind === 'FunBind' && n.clauses.length >= 2)
      n.clauses.forEach((cl, i) =>
        out.push({ kind: 'delete-clause', edits: [deleteItem(n.clauses, i)], loc: loc(cl) }),
      );
    if (n.kind === 'FunClause' && n.resultTy) {
      const last = n.params[n.params.length - 1];
      if (last)
        out.push({
          kind: 'drop-annotation',
          edits: [{ span: { start: last.span.end, end: n.resultTy.span.end }, newText: '' }],
          loc: loc(n.resultTy),
        });
    }
  });
  return out;
}

/** Remove the i-th clause (or rule) together with its `|`. */
function deleteItem(items: readonly AnyNode[], i: number): TextEditLike {
  const it = items[i]!;
  if (i === 0) return { span: { start: it.span.start, end: items[1]!.span.start }, newText: '' };
  return { span: { start: items[i - 1]!.span.end, end: it.span.end }, newText: '' };
}

/**
 * A pattern that matches anything but keeps the variables it binds, or null
 * when there is none (a plain variable, a tuple of variables).
 */
function patternHole(
  ctx: ExplainContext,
  p: Pat,
  used: ReadonlySet<string>,
  parent: AnyNode | null,
): string | null {
  const vars = ctx.patternVariables(p).filter((v) => used.has(v.name));
  switch (p.kind) {
    case 'WildPat':
      return null;
    case 'ConstPat':
      return '_';
    case 'VarPat':
      if (ctx.isConstructorName(p.name.name)) return '_';
      // An unused variable can already be anything; a used one cannot be holed.
      return null;
    case 'ConAppPat':
      if (vars.length === 0) return '_';
      // Keep the variables: `SOME x` -> `x`, `Node (l, x, r)` -> `(l, x, r)`.
      return ctx.text(p.arg.id);
    case 'ListPat':
    case 'TuplePat':
    case 'RecordPat':
    case 'InfixConPat':
      if (vars.length === 0) return '_';
      if (p.kind === 'InfixConPat' && vars.length === 1 && parent) return null;
      return null;
    case 'AnnotPat':
    case 'AsPat':
      return null;
  }
}
