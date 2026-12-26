/**
 * Everything the explainer needs to look up while explaining clashes: nodes
 * by id and their parents, constraints by id, the substitution, source text
 * and lines, and where a name used in the program was defined.
 */
import type {
  AnyNode,
  Dec,
  Exp,
  FunBind,
  LongId,
  NodeId,
  Pat,
  Program,
  StrDec,
  TopDec,
} from '../contracts/ast.js';
import type { Constraint, ConstraintId } from '../contracts/constraints.js';
import { SourceFile, type Span } from '../contracts/span.js';
import type { DecTrace } from '../contracts/trace.js';
import type { Type } from '../contracts/types.js';
import { forEachNode } from '../ast/nodes.js';
import { TOP_LEVEL, STRUCTURES } from '../basis/basis.js';
import type { ExplainInput } from './index.js';
import { Subst } from './subst.js';

/** Where a value name used in the program comes from. */
export type Definition =
  /** Bound by `fun` (node = the FunBind). */
  | { readonly kind: 'fun'; readonly bind: FunBind; readonly name: string }
  /** Bound by a pattern variable: a `val`, a function parameter, a case arm (node = the VarPat). */
  | { readonly kind: 'pat'; readonly pat: Pat; readonly name: string }
  /** A datatype or exception constructor declared in the program. */
  | { readonly kind: 'con'; readonly node: AnyNode; readonly name: string }
  /** Something from the Basis (top-level or a structure such as Int). */
  | { readonly kind: 'basis'; readonly name: string; readonly status: 'var' | 'con' | 'exn' }
  | { readonly kind: 'unknown'; readonly name: string };

const BASIS_CONSTRUCTORS = new Set(TOP_LEVEL.filter((v) => v.status !== 'var').map((v) => v.name));
const BASIS_VALUES = new Set(TOP_LEVEL.map((v) => v.name));

export class ExplainContext {
  readonly input: ExplainInput;
  readonly file: SourceFile;
  readonly nodes = new Map<NodeId, AnyNode>();
  readonly parents = new Map<NodeId, AnyNode | null>();
  readonly constraints = new Map<ConstraintId, Constraint>();
  /** The substitution after solving everything (for final types). */
  readonly finalSubst: Subst;
  /** Constructor names declared in the program (datatypes and exceptions). */
  readonly declaredConstructors = new Set<string>();

  constructor(input: ExplainInput) {
    this.input = input;
    this.file = new SourceFile(input.source);
    forEachNode(input.program, (n, parent) => {
      this.nodes.set(n.id, n);
      this.parents.set(n.id, parent);
    });
    for (const c of input.constraints) this.constraints.set(c.id, c);
    this.finalSubst = new Subst(input.solverLog);
    for (const n of this.nodes.values()) {
      if (n.kind === 'ConBind') this.declaredConstructors.add(n.name.name);
      if (n.kind === 'ExNew' || n.kind === 'ExAlias') this.declaredConstructors.add(n.name.name);
    }
    for (const [name, b] of input.env.values)
      if (b.status !== 'var') this.declaredConstructors.add(name);
  }

  node(id: NodeId): AnyNode | undefined {
    return this.nodes.get(id);
  }

  parent(id: NodeId): AnyNode | null {
    return this.parents.get(id) ?? null;
  }

  /** Ancestors from the node's parent up to the Program. */
  *ancestors(id: NodeId): Generator<AnyNode> {
    let p = this.parent(id);
    while (p) {
      yield p;
      p = this.parent(p.id);
    }
  }

  topDecOf(id: NodeId): TopDec | null {
    const self = this.node(id);
    if (self?.kind === 'TopDec') return self;
    for (const a of this.ancestors(id)) if (a.kind === 'TopDec') return a;
    return null;
  }

  /** The substitution as it was when constraint `c` was being solved. */
  substAt(c: ConstraintId): Subst {
    return Subst.until(this.input.solverLog, c);
  }

  text(id: NodeId | Span): string {
    const span = typeof id === 'number' ? this.node(id)?.span : id;
    return span ? this.file.slice(span) : '';
  }

  line(id: NodeId | Span): number {
    const span = typeof id === 'number' ? this.node(id)?.span : id;
    return span ? this.file.locate(span.start).line : 0;
  }

  isConstructorName(name: string): boolean {
    return BASIS_CONSTRUCTORS.has(name) || this.declaredConstructors.has(name);
  }

  /** The final (fully solved) type of a node, if inference recorded one. */
  finalType(id: NodeId): Type | null {
    const t = this.input.nodeTypes.get(id);
    return t ? this.finalSubst.apply(t) : null;
  }

  trace(dec: NodeId): DecTrace | undefined {
    return this.input.traces.find((t) => t.dec === dec);
  }

  /**
   * The nodes the trace's clash line (or, for a constraint that was solved,
   * its unify line) for constraint `c` highlights: by inference's convention the
   * expected side's code first and the actual side's code last (`[map size,
   * 1]` for `map size [1, 2, 3]`).
   */
  clashFocus(c: ConstraintId): { readonly nodes: readonly AnyNode[]; readonly clash: boolean } {
    let unify: readonly NodeId[] | null = null;
    for (const t of this.input.traces)
      for (const line of t.lines) {
        if (line.constraint !== c) continue;
        if (line.fact.kind === 'clash') return { nodes: this.nodesOf(line.focus), clash: true };
        if (line.fact.kind === 'equal') unify = line.focus;
      }
    return { nodes: unify ? this.nodesOf(unify) : [], clash: false };
  }

  private nodesOf(ids: readonly NodeId[]): AnyNode[] {
    return ids.map((id) => this.node(id)).filter((n): n is AnyNode => !!n);
  }

  /** True when `inner` is `outer` or inside it. */
  within(inner: NodeId, outer: NodeId): boolean {
    if (inner === outer) return true;
    for (const a of this.ancestors(inner)) if (a.id === outer) return true;
    return false;
  }

  /** The value variables a pattern binds, as their VarPat / AsPat nodes. */
  patternVariables(p: Pat, out: { name: string; node: Pat }[] = []): { name: string; node: Pat }[] {
    switch (p.kind) {
      case 'VarPat':
        if (p.name.qualifiers.length === 0 && !this.isConstructorName(p.name.name))
          out.push({ name: p.name.name, node: p });
        return out;
      case 'WildPat':
      case 'ConstPat':
        return out;
      case 'RecordPat':
        for (const f of p.fields) this.patternVariables(f.pat, out);
        return out;
      case 'TuplePat':
      case 'ListPat':
        for (const e of p.elems) this.patternVariables(e, out);
        return out;
      case 'ConAppPat':
        return this.patternVariables(p.arg, out);
      case 'InfixConPat':
        this.patternVariables(p.left, out);
        return this.patternVariables(p.right, out);
      case 'AnnotPat':
        return this.patternVariables(p.pat, out);
      case 'AsPat':
        out.push({ name: p.name.name, node: p });
        return this.patternVariables(p.pat, out);
    }
  }

  /**
   * Find where the value name used at `use` (a VarExp) was bound, by walking
   * the scopes that enclose it. Constructors and Basis names are reported as
   * such.
   */
  definitionOf(use: Exp & { kind: 'VarExp' }): Definition {
    const { qualifiers, name } = use.name;
    if (qualifiers.length > 0) {
      const struct = STRUCTURES[qualifiers.join('.')];
      if (struct?.some((v) => v.name === name))
        return { kind: 'basis', name: `${qualifiers.join('.')}.${name}`, status: 'var' };
      return { kind: 'unknown', name: [...qualifiers, name].join('.') };
    }
    let child: AnyNode = use;
    for (const scope of this.ancestors(use.id)) {
      const found = this.lookupIn(scope, child, name);
      if (found) return found;
      child = scope;
    }
    const basis = TOP_LEVEL.find((v) => v.name === name);
    if (basis && BASIS_VALUES.has(name)) return { kind: 'basis', name, status: basis.status };
    return { kind: 'unknown', name };
  }

  /** Bindings of `name` made by `scope` that are visible inside its child `from`. */
  private lookupIn(scope: AnyNode, from: AnyNode, name: string): Definition | null {
    switch (scope.kind) {
      case 'FunClause': {
        if (from === scope.body || (scope.resultTy === null && from.id === scope.body.id)) {
          for (const p of scope.params) {
            const v = this.patternVariables(p).find((x) => x.name === name);
            if (v) return { kind: 'pat', pat: v.node, name };
          }
        }
        return null;
      }
      case 'FunDec': {
        const b = scope.bindings.find((x) => x.name.name === name);
        return b ? { kind: 'fun', bind: b, name } : null;
      }
      case 'MatchRule': {
        if (from.id !== scope.exp.id) return null;
        const v = this.patternVariables(scope.pat).find((x) => x.name === name);
        return v ? { kind: 'pat', pat: v.node, name } : null;
      }
      case 'ValDec': {
        // Only `val rec` bindings are visible inside their own right-hand sides.
        for (const b of scope.bindings) {
          if (!b.rec) continue;
          const v = this.patternVariables(b.pat).find((x) => x.name === name);
          if (v) return { kind: 'pat', pat: v.node, name };
        }
        return null;
      }
      case 'LetExp':
        return this.lookupInDecs(scope.decs, from, name);
      case 'LocalDec':
        return this.lookupInDecs([...scope.locals, ...scope.body], from, name);
      case 'Program':
        return this.lookupInDecs(
          scope.decs.map((d) => d.dec as StrDec),
          from.kind === 'TopDec' ? (from.dec as AnyNode) : from,
          name,
        );
      case 'StructStrExp':
        return this.lookupInDecs(scope.decs, from, name);
      default:
        return null;
    }
  }

  /** The last binding of `name` among declarations that come before `from`. */
  private lookupInDecs(
    decs: readonly (StrDec | Dec)[],
    from: AnyNode,
    name: string,
  ): Definition | null {
    let found: Definition | null = null;
    for (const d of decs) {
      if (d.span.start >= from.span.start && d.id !== from.id) break;
      if (d.id === from.id) {
        // Inside a `fun`, the functions it defines are visible (handled by the FunDec case).
        break;
      }
      const here = this.bindingsOfDec(d, name);
      if (here) found = here;
    }
    return found;
  }

  private bindingsOfDec(d: StrDec | Dec, name: string): Definition | null {
    switch (d.kind) {
      case 'FunDec': {
        const b = d.bindings.find((x) => x.name.name === name);
        return b ? { kind: 'fun', bind: b, name } : null;
      }
      case 'ValDec':
        for (const b of d.bindings) {
          const v = this.patternVariables(b.pat).find((x) => x.name === name);
          if (v) return { kind: 'pat', pat: v.node, name };
        }
        return null;
      case 'DatatypeDec':
        for (const db of d.bindings)
          for (const cb of db.constructors)
            if (cb.name.name === name) return { kind: 'con', node: cb, name };
        return null;
      case 'ExceptionDec':
        for (const eb of d.bindings)
          if (eb.name.name === name) return { kind: 'con', node: eb, name };
        return null;
      case 'LocalDec': {
        let found: Definition | null = null;
        for (const x of d.body) found = this.bindingsOfDec(x, name) ?? found;
        return found;
      }
      default:
        return null;
    }
  }

  /**
   * True when `id` (an operator or a name used as a value) is the Basis's own:
   * not a name the program binds again (`val op + = fn (x : string, y) => x ^ y`).
   * Only then may an explanation say what the Basis's + or map does.
   */
  isBasis(id: LongId): boolean {
    let b = this.basisNames.get(id.id);
    if (b === undefined) {
      const use = { kind: 'VarExp', id: id.id, span: id.span, name: id } as Exp & {
        kind: 'VarExp';
      };
      b = this.definitionOf(use).kind === 'basis';
      this.basisNames.set(id.id, b);
    }
    return b;
  }

  private readonly basisNames = new Map<NodeId, boolean>();

  /** The Program root. */
  get program(): Program {
    return this.input.program;
  }
}
